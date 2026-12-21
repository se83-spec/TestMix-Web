"use strict";

(() => {
  const $ = (id) => document.getElementById(id);

  const STORAGE = {
    bank: "testmix_web_bank_v1",
    session: "testmix_web_session_v1"
  };

  let bank = [];
  let session = null;
  let messageTimer = null;

  const sections = [
    "home",
    "pastePanel",
    "quiz",
    "results",
    "review"
  ];

  function showScreen(name) {
    sections.forEach((id) => {
      $(id).classList.toggle("hidden", id !== name);
    });

    window.scrollTo(0, 0);
  }

  function notify(text, type = "") {
    const box = $("message");

    box.textContent = text;
    box.className = "show" + (type ? " " + type : "");

    clearTimeout(messageTimer);

    messageTimer = setTimeout(() => {
      box.className = "";
    }, 4500);
  }

  function saveValue(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      notify(
        "Не удалось сохранить данные на устройстве. " +
        "Проверьте свободное место и настройки браузера.",
        "error"
      );
      return false;
    }
  }

  function readValue(key) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : null;
    } catch (error) {
      return null;
    }
  }

  function removeValue(key) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      notify("Не удалось удалить сохранённые данные.", "error");
    }
  }

  function validQuestion(q) {
    return q &&
      typeof q.text === "string" &&
      q.text.trim() !== "" &&
      Array.isArray(q.options) &&
      q.options.length >= 2 &&
      q.options.length <= 30 &&
      q.options.every(
        (option) => typeof option === "string" && option.trim() !== ""
      ) &&
      Number.isInteger(q.correct) &&
      q.correct >= 0 &&
      q.correct < q.options.length;
  }

  function validSession(value) {
    return value &&
      Array.isArray(value.questions) &&
      value.questions.length > 0 &&
      value.questions.every(validQuestion) &&
      Array.isArray(value.answers) &&
      value.answers.length === value.questions.length &&
      value.answers.every((answer, index) =>
        Number.isInteger(answer) &&
        answer >= -1 &&
        answer < value.questions[index].options.length
      ) &&
      Number.isInteger(value.current) &&
      value.current >= 0 &&
      value.current < value.questions.length &&
      typeof value.learning === "boolean";
  }

  function saveSession() {
    if (session) {
      saveValue(STORAGE.session, session);
    }
  }

  function updateHome() {
    $("bankCount").textContent =
      "Загружено вопросов: " + bank.length;

    if (bank.length > 0) {
      const current = Number($("countInput").value);

      if (!Number.isInteger(current) || current < 1) {
        $("countInput").value = Math.min(20, bank.length);
      } else if (current > bank.length) {
        $("countInput").value = bank.length;
      }
    }
  }

  function shuffled(items) {
    const result = items.slice();

    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }

    return result;
  }

  function copyQuestion(question, shuffleAnswers) {
    const indexes = question.options.map((_, i) => i);
    const order = shuffleAnswers ? shuffled(indexes) : indexes;

    return {
      text: question.text,
      options: order.map((i) => question.options[i]),
      correct: order.indexOf(question.correct)
    };
  }

  function normalize(text) {
    return String(text || "")
      .replace(/\uFEFF/g, "")
      .replace(/\r\n?/g, "\n")
      .replace(/[\u00A0\u202F]/g, " ")
      .replace(/\u200B/g, "")
      .trim();
  }

  const questionNumber =
    /^\s*\d{1,5}[.)]\s*.+$/;

  const answerLine =
    /^(?:ответ|правильный ответ|answer|дұрыс жауап|жауап)\s*[:\-–—]\s*([A-Za-zА-Яа-яЁё]|\d{1,2})[.)]?\s*$/iu;

  function splitBlocks(content) {
    const tag = /<question\s*>/i;

    if (tag.test(content)) {
      const parts = content.split(/<question\s*>/i);

      return {
        tagged: true,
        blocks: parts.slice(1).map((part) => part.trim())
      };
    }

    const lines = content.split("\n");
    const first = lines.find((line) => line.trim()) || "";
    const numbered = questionNumber.test(first.trim());

    const blocks = [];
    let current = [];
    let pendingBlank = false;

    for (const original of lines) {
      const line = original.trim();

      if (!line) {
        pendingBlank = true;
        continue;
      }

      const beginsNumbered =
        numbered && questionNumber.test(line);

      const beginsUnnumbered =
        !numbered &&
        pendingBlank &&
        !answerLine.test(line);

      if (current.length && (beginsNumbered || beginsUnnumbered)) {
        blocks.push(current.join("\n"));
        current = [];
      }

      current.push(line);
      pendingBlank = false;
    }

    if (current.length) {
      blocks.push(current.join("\n"));
    }

    return { tagged: false, blocks };
  }

  function parseBlock(block, tagged, firstCorrect) {
    let lines;

    if (tagged) {
      const prepared = block
        .replace(/<variantright\s*>/gi, "<variant>*")
        .replace(/<\/(?:question|variant|variantright)\s*>/gi, "");

      lines = prepared.split(/<variant\s*>/i);
    } else {
      lines = block.split("\n");
    }

    if (lines.length < 3) {
      throw new Error("Недостаточно вариантов ответа.");
    }

    let text = lines[0].trim();

    if (!tagged) {
      text = text.replace(/^\d{1,5}[.)]\s*/, "").trim();
    }

    if (!text) {
      throw new Error("Пустой текст вопроса.");
    }

    const options = [];
    const labels = new Map();

    let right = -1;
    let explicitAnswer = null;

    for (let i = 1; i < lines.length; i++) {
      let option = lines[i].trim();

      if (!option) {
        if (tagged) {
          throw new Error("Обнаружен пустой вариант.");
        }

        continue;
      }

      const answerMatch = option.match(answerLine);

      if (answerMatch) {
        if (explicitAnswer !== null) {
          throw new Error("Несколько строк с ответами.");
        }

        explicitAnswer = answerMatch[1].toUpperCase();
        continue;
      }

      let marked = false;

      const startMark = /^(?:\*|\+|✅|✓|✔)\uFE0F?\s*/u;
      const endMark = /(?:✅|✓|✔)\uFE0F?\s*$/u;

      if (startMark.test(option)) {
        marked = true;
        option = option.replace(startMark, "").trim();
      }

      const labelMatch = option.match(
        /^([A-Za-zА-Яа-яЁё])[.)]\s*/
      );

      if (labelMatch) {
        const label = labelMatch[1].toUpperCase();

        if (labels.has(label)) {
          throw new Error(
            "Повторяется обозначение варианта: " + label
          );
        }

        labels.set(label, options.length);
        option = option.slice(labelMatch[0].length).trim();
      }

      if (startMark.test(option)) {
        marked = true;
        option = option.replace(startMark, "").trim();
      }

      if (endMark.test(option)) {
        marked = true;
        option = option.replace(endMark, "").trim();
      }

      if (!option) {
        throw new Error("Пустой вариант ответа.");
      }

      if (marked) {
        if (right !== -1) {
          throw new Error(
            "Отмечено несколько правильных ответов."
          );
        }

        right = options.length;
      }

      options.push(option);

      if (options.length > 30) {
        throw new Error(
          "Слишком много вариантов. Максимум — 30."
        );
      }
    }

    if (options.length < 2) {
      throw new Error(
        "Недостаточно вариантов ответа. Нужно минимум два."
      );
    }

    if (explicitAnswer !== null) {
      let resolved = -1;

      if (/^\d+$/.test(explicitAnswer)) {
        resolved = Number(explicitAnswer) - 1;
      } else if (labels.has(explicitAnswer)) {
        resolved = labels.get(explicitAnswer);
      }

      if (resolved < 0 || resolved >= options.length) {
        throw new Error(
          "Указанный правильный ответ не найден."
        );
      }

      if (right !== -1 && right !== resolved) {
        throw new Error(
          "Отметка не совпадает со строкой ответа."
        );
      }

      right = resolved;
    }

    let assumedFirst = false;

    if (right === -1 && firstCorrect) {
      right = 0;
      assumedFirst = true;
    }

    if (right === -1) {
      throw new Error(
        "Правильный ответ не определён."
      );
    }

    return {
      question: { text, options, correct: right },
      assumedFirst
    };
  }

  function parseTest(content, firstCorrect) {
    content = normalize(content);

    if (!content) {
      throw new Error("Текст пуст.");
    }

    if (content.length > 12000000) {
      throw new Error("Текст слишком большой.");
    }

    const { tagged, blocks } = splitBlocks(content);

    if (!blocks.length) {
      throw new Error("Вопросы не найдены.");
    }

    if (blocks.length > 10000) {
      throw new Error("Максимум — 10 000 блоков.");
    }

    const questions = [];
    const skipped = [];
    let assumed = 0;

    blocks.forEach((block, index) => {
      try {
        const result = parseBlock(
          block,
          tagged,
          firstCorrect
        );

        questions.push(result.question);

        if (result.assumedFirst) {
          assumed++;
        }
      } catch (error) {
        skipped.push({
          number: index + 1,
          reason: error.message || "Ошибка распознавания."
        });
      }
    });

    return { questions, skipped, assumed };
  }

  function offerImport(content) {
    const result = parseTest(
      content,
      $("firstAnswerCorrect").checked
    );

    if (!result.questions.length) {
      const first = result.skipped[0];

      throw new Error(
        "Не удалось распознать ни одного вопроса." +
        (first
          ? "\n\nПервый проблемный блок №" +
            first.number + ": " + first.reason
          : "")
      );
    }

    let summary =
      "Распознано вопросов: " + result.questions.length +
      "\nПропущено блоков: " + result.skipped.length +
      "\nПервый ответ принят за правильный: " + result.assumed;

    if (result.skipped.length) {
      const first = result.skipped[0];

      summary +=
        "\n\nПервый проблемный блок №" +
        first.number + ": " + first.reason +
        "\n\nОдин блок может содержать несколько вопросов. " +
        "После загрузки проверьте количество и содержание.";
    }

    if (result.assumed) {
      summary +=
        "\n\nПроверьте, что первый вариант действительно правильный.";
    }

    if (bank.length) {
      summary += "\n\nТекущий банк будет заменён.";
    }

    summary += "\n\nЗагрузить распознанные вопросы?";

    if (!window.confirm(summary)) {
      return;
    }

    if (!saveValue(STORAGE.bank, result.questions)) {
      return;
    }

    bank = result.questions;
    $("countInput").value = Math.min(20, bank.length);

    updateHome();
    showScreen("home");

    notify(
      "Загружено вопросов: " + bank.length,
      "success"
    );
  }

  async function readDocx(file) {
    if (!window.JSZip) {
      throw new Error(
        "Не загружен модуль чтения Word. " +
        "Проверьте интернет и обновите страницу."
      );
    }

    if (file.size > 16000000) {
      throw new Error("Файл слишком большой.");
    }

    const zip = await window.JSZip.loadAsync(
      await file.arrayBuffer()
    );

    const documentFile = zip.file("word/document.xml");

    if (!documentFile) {
      throw new Error(
        "Не найден текст документа. Выберите файл DOCX."
      );
    }

    const xml = await documentFile.async("string");

    if (xml.length > 24000000) {
      throw new Error("Документ слишком большой.");
    }

    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
      throw new Error(
        "Неподдерживаемая структура документа Word."
      );
    }

    const doc = new DOMParser().parseFromString(
      xml,
      "application/xml"
    );

    if (doc.getElementsByTagName("parsererror").length) {
      throw new Error("Не удалось прочитать документ Word.");
    }

    const namespace =
      "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    const paragraphs = Array.from(
      doc.getElementsByTagNameNS(namespace, "p")
    );

    let output = "";

    for (const paragraph of paragraphs) {
      const nodes = paragraph.getElementsByTagName("*");

      for (const node of nodes) {
        if (node.namespaceURI !== namespace) {
          continue;
        }

        if (node.localName === "t") {
          output += node.textContent || "";
        } else if (
          node.localName === "br" ||
          node.localName === "cr"
        ) {
          output += "\n";
        } else if (node.localName === "tab") {
          output += " ";
        }
      }

      output += "\n";

      if (output.length > 12000000) {
        throw new Error("В документе слишком много текста.");
      }
    }

    return output;
  }

  async function importFile(file) {
    if (!file) return;

    const name = file.name.toLowerCase();

    if (name.endsWith(".docx")) {
      offerImport(await readDocx(file));
      return;
    }

    if (name.endsWith(".txt")) {
      if (file.size > 12000000) {
        throw new Error("Файл слишком большой.");
      }

      const text = await file.text();

      if (text.includes("\uFFFD") || text.includes("\u0000")) {
        throw new Error(
          "Не удалось прочитать кодировку TXT. " +
          "Сохраните файл в UTF-8."
        );
      }

      offerImport(text);
      return;
    }

    throw new Error(
      "Поддерживаются файлы Word .docx и TXT."
    );
  }

  function answeredCount() {
    return session.answers.filter((a) => a !== -1).length;
  }

  function renderQuiz() {
    if (!session) {
      showScreen("home");
      return;
    }

    showScreen("quiz");

    const index = session.current;
    const question = session.questions[index];
    const answer = session.answers[index];

    $("quizHeader").textContent =
      "Вопрос " + (index + 1) +
      " / " + session.questions.length +
      "    •    Отвечено: " + answeredCount() +
      "    •    Осталось: " +
      (session.questions.length - answeredCount());

    $("questionText").textContent = question.text;
    $("options").replaceChildren();

    question.options.forEach((option, optionIndex) => {
      const button = document.createElement("button");

      button.type = "button";
      button.textContent =
        String.fromCharCode(65 + optionIndex) + ". " + option;

      if (answer !== -1) {
        if (session.learning && optionIndex === question.correct) {
          button.classList.add("correct");
        } else if (
          session.learning &&
          optionIndex === answer &&
          answer !== question.correct
        ) {
          button.classList.add("wrong");
        } else if (!session.learning && optionIndex === answer) {
          button.classList.add("selected");
        }
      }

      button.addEventListener("click", () => {
        if (session.learning && session.answers[index] !== -1) {
          return;
        }

        session.answers[index] = optionIndex;
        saveSession();
        renderQuiz();
      });

      $("options").appendChild(button);
    });

    const feedback = $("quizFeedback");

    if (answer === -1) {
      feedback.classList.add("hidden");
      feedback.textContent = "";
    } else {
      feedback.classList.remove("hidden");

      if (!session.learning) {
        feedback.textContent = "✓ Ответ сохранён";
      } else if (answer === question.correct) {
        feedback.textContent = "✓ Правильно!";
      } else {
        feedback.textContent =
          "✗ Неправильно. Правильный ответ: " +
          question.options[question.correct];
      }
    }

    $("prevBtn").disabled = index === 0;

    $("nextBtn").disabled =
      index === session.questions.length - 1;
  }

  function startTest() {
    if (!bank.length) {
      notify("Сначала загрузите вопросы.", "error");
      return;
    }

    const count = Number($("countInput").value);

    if (!Number.isInteger(count) || count < 1 || count > bank.length) {
      notify(
        "Введите количество от 1 до " + bank.length + ".",
        "error"
      );
      return;
    }

    if (session && !session.finished) {
      const replace = window.confirm(
        "Незавершённый тест будет заменён. Начать новый?"
      );

      if (!replace) return;
    }

    const source = $("shuffleQuestions").checked
      ? shuffled(bank)
      : bank.slice();

    const questions = source
      .slice(0, count)
      .map((question) =>
        copyQuestion(question, $("shuffleAnswers").checked)
      );

    session = {
      questions,
      answers: questions.map(() => -1),
      current: 0,
      learning: $("learningMode").checked,
      finished: false
    };

    saveSession();
    renderQuiz();
  }

  function finishTest() {
    if (!session) return;

    const unanswered =
      session.questions.length - answeredCount();

    let message = "Завершить тест?";

    if (unanswered) {
      message +=
        "\n\nБез ответа: " + unanswered +
        ". Пропущенные вопросы уменьшат итоговый процент.";
    }

    if (!window.confirm(message)) return;

    session.finished = true;
    saveSession();
    renderResults();
  }

  function renderResults() {
    if (!session) {
      showScreen("home");
      return;
    }

    const total = session.questions.length;

    const correct = session.answers.reduce(
      (sum, answer, index) =>
        sum + (answer === session.questions[index].correct ? 1 : 0),
      0
    );

    const skipped = session.answers.filter(
      (answer) => answer === -1
    ).length;

    const wrong = total - correct - skipped;

    const percent = Math.round(correct * 100 / total);

    $("resultText").textContent =
      "Результат: " + percent + "%" +
      " • Всего: " + total +
      " • Правильно: " + correct +
      " • Ошибок: " + wrong +
      " • Без ответа: " + skipped;

    showScreen("results");
  }

  function renderReview() {
    if (!session) return;

    const list = $("reviewList");
    list.replaceChildren();

    session.questions.forEach((question, index) => {
      const card = document.createElement("div");
      card.className = "card";

      const heading = document.createElement("h3");
      heading.textContent = (index + 1) + ". " + question.text;
      card.appendChild(heading);

      const selected = session.answers[index];

      question.options.forEach((option, optionIndex) => {
        const line = document.createElement("p");

        let prefix = "• ";

        if (optionIndex === question.correct) {
          prefix = "✓ ";
          line.style.color = "#34d399";
        } else if (optionIndex === selected) {
          prefix = "✗ ";
          line.style.color = "#fb7185";
        }

        line.textContent = prefix + option;
        card.appendChild(line);
      });

      if (selected === -1) {
        const skipped = document.createElement("p");
        skipped.textContent = "Без ответа";
        skipped.className = "muted";
        card.appendChild(skipped);
      }

      list.appendChild(card);
    });

    showScreen("review");
  }

  $("importBtn").addEventListener("click", () => {
    $("fileInput").click();
  });

  $("fileInput").addEventListener("change", async (event) => {
    const file = event.target.files[0];

    try {
      await importFile(file);
    } catch (error) {
      notify(error.message || "Ошибка загрузки файла.", "error");
    } finally {
      event.target.value = "";
    }
  });

  $("pasteBtn").addEventListener("click", () => {
    showScreen("pastePanel");
  });

  $("pasteHomeBtn").addEventListener("click", () => {
    showScreen("home");
  });

  $("parsePasteBtn").addEventListener("click", () => {
    try {
      offerImport($("pasteText").value);
    } catch (error) {
      notify(error.message || "Ошибка распознавания.", "error");
    }
  });

  $("demoBtn").addEventListener("click", () => {
    const example =
      "1. Столица России?\n" +
      "А) Казань\n" +
      "Б) Москва\n" +
      "В) Омск\n" +
      "Ответ: Б\n\n" +
      "2. Сколько будет 2 + 2?\n" +
      "3\n" +
      "*4\n" +
      "5\n\n" +
      "3. Столица Франции?\n" +
      "Рим\n" +
      "*Париж\n" +
      "Берлин";

    try {
      offerImport(example);
    } catch (error) {
      notify(error.message || "Ошибка примера.", "error");
    }
  });

  $("clearBankBtn").addEventListener("click", () => {
    if (!bank.length) {
      notify("Банк уже пуст.");
      return;
    }

    if (!window.confirm("Удалить банк вопросов с этого устройства?")) {
      return;
    }

    removeValue(STORAGE.bank);
    bank = [];
    updateHome();

    notify("Банк удалён.", "success");
  });

  $("startBtn").addEventListener("click", startTest);

  $("prevBtn").addEventListener("click", () => {
    if (session && session.current > 0) {
      session.current--;
      saveSession();
      renderQuiz();
    }
  });

  $("nextBtn").addEventListener("click", () => {
    if (
      session &&
      session.current < session.questions.length - 1
    ) {
      session.current++;
      saveSession();
      renderQuiz();
    }
  });

  $("finishBtn").addEventListener("click", finishTest);

  $("exitBtn").addEventListener("click", () => {
    if (!session) return;

    if (window.confirm(
      "Выйти? Прогресс будет сохранён на этом устройстве."
    )) {
      saveSession();
      showScreen("home");
      notify("Прогресс сохранён.", "success");
    }
  });

  $("reviewBtn").addEventListener("click", renderReview);
  $("reviewBackBtn").addEventListener("click", renderResults);

  $("resultsHomeBtn").addEventListener("click", () => {
    showScreen("home");
  });

  $("retryBtn").addEventListener("click", () => {
    if (!session) return;

    session.answers = session.questions.map(() => -1);
    session.current = 0;
    session.finished = false;

    saveSession();
    renderQuiz();
  });

  // Кнопка продолжения добавляется только при наличии прогресса.
  const resumeButton = document.createElement("button");
  resumeButton.type = "button";
  resumeButton.className = "green";
  resumeButton.textContent = "▶ Продолжить сохранённый тест";

  resumeButton.addEventListener("click", () => {
    if (session && !session.finished) {
      renderQuiz();
    }
  });

  $("home").insertBefore(
    resumeButton,
    $("home").firstChild
  );

  function updateResumeButton() {
    resumeButton.classList.toggle(
      "hidden",
      !session || session.finished
    );
  }

  // Обновляем кнопку при каждом показе главной.
  const originalShowScreen = showScreen;

  showScreen = function (name) {
    if (name === "home") {
      updateResumeButton();
    }

    originalShowScreen(name);
  };

  const storedBank = readValue(STORAGE.bank);

  if (
    Array.isArray(storedBank) &&
    storedBank.every(validQuestion)
  ) {
    bank = storedBank;
  }

  const storedSession = readValue(STORAGE.session);

  if (validSession(storedSession)) {
    session = storedSession;
  }

  updateHome();
  updateResumeButton();
  showScreen("home");
})();
