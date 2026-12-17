export function playgroundHtml(livePack = false): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="description" content="Pack a public GitHub repository into token-budgeted context for a coding agent.">
  <title>ctxpack</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0c0c0f;
      --panel: #14141a;
      --panel-2: #1c1c24;
      --line: rgba(255, 255, 255, 0.08);
      --text: #f4f4f5;
      --muted: #b7b7c2;
      --accent: #7C5CFF;
      --danger: #ff9b9b;
      --ok: #8ee0b0;
      --mono: ui-monospace, "SFMono-Regular", "Cascadia Code", Menlo, Consolas, monospace;
      --sans: "Segoe UI", ui-sans-serif, system-ui, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 16px;
      line-height: 1.5;
    }
    a { color: inherit; }
    header, main, footer { width: min(1120px, calc(100% - 32px)); margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
      padding: 28px 0 20px;
      border-bottom: 1px solid var(--line);
    }
    .mark { display: flex; flex-direction: column; gap: 4px; }
    .mark strong {
      font-family: var(--mono);
      font-size: 22px;
      font-weight: 500;
      letter-spacing: -0.04em;
    }
    .mark strong::before {
      content: "";
      display: inline-block;
      width: 10px;
      height: 10px;
      margin-right: 8px;
      background: var(--accent);
      transform: translateY(-1px);
    }
    .mark span, .note, footer { color: var(--muted); }
    .mark span, footer, .meta, .chip, button, input, textarea, .why li { font-family: var(--mono); }
    main { padding: 28px 0 48px; }
    form, .result, .error {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 12px;
    }
    form { padding: 18px; display: grid; gap: 14px; }
    label { display: grid; gap: 6px; font-size: 13px; color: var(--muted); }
    input, textarea {
      width: 100%;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--text);
      border-radius: 8px;
      padding: 10px 12px;
      font: 14px/1.45 var(--mono);
    }
    textarea { min-height: 88px; resize: vertical; }
    input:focus, textarea:focus, button:focus-visible, .chip:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .chip, button {
      border: 1px solid var(--line);
      background: var(--panel-2);
      color: var(--text);
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 13px;
      cursor: pointer;
    }
    .chip[aria-pressed="true"], button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #0c0c0f;
    }
    button.primary { border-radius: 8px; padding: 10px 16px; font-weight: 600; }
    button:disabled { opacity: 0.6; cursor: progress; }
    .note { margin: 0; font-size: 13px; }
    .error { display: none; margin-top: 16px; padding: 12px 14px; color: var(--danger); }
    .result { display: none; margin-top: 16px; padding: 16px; }
    .stats { display: flex; flex-wrap: wrap; gap: 10px 18px; margin-bottom: 14px; }
    .stats b { font-family: var(--mono); font-weight: 500; }
    .meter { height: 8px; background: var(--panel-2); border-radius: 99px; overflow: hidden; margin: 8px 0 16px; }
    .meter span { display: block; height: 100%; width: 0; background: var(--accent); }
    .split { display: grid; grid-template-columns: minmax(240px, 320px) 1fr; gap: 14px; }
    .why, pre {
      margin: 0;
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 8px;
      min-height: 240px;
    }
    .why { list-style: none; padding: 8px; }
    .why li { padding: 8px; border-bottom: 1px solid var(--line); font-size: 12px; }
    .why li:last-child { border-bottom: 0; }
    .why small { display: block; color: var(--muted); white-space: normal; }
    pre {
      padding: 14px;
      overflow: auto;
      font: 12.5px/1.5 var(--mono);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    footer {
      display: flex;
      gap: 16px;
      padding: 8px 0 32px;
      font-size: 13px;
    }
    @media (max-width: 800px) {
      .split { grid-template-columns: 1fr; }
      header { align-items: flex-start; flex-direction: column; }
    }
  </style>
</head>
<body>
  <header>
    <div class="mark">
      <strong>ctxpack</strong>
      <span>context, budgeted</span>
    </div>
    <p class="note">${livePack ? "Live packing is on. Tokens use estimate-v1." : "Precomputed sample only. Other repositories: run locally via CLI."}</p>
  </header>
  <main>
    <form id="pack-form">
      <label>Repository URL
        <input name="repo" type="url" required value="https://github.com/sindresorhus/ky" spellcheck="false" autocomplete="off">
      </label>
      <label>Query
        <textarea name="query" required maxlength="2000">add retry to the http client</textarea>
      </label>
      <div class="row" role="group" aria-label="Token budget">
        <button class="chip" type="button" data-budget="4k">4k</button>
        <button class="chip" type="button" data-budget="8k" aria-pressed="true">8k</button>
        <button class="chip" type="button" data-budget="16k">16k</button>
        <button class="chip" type="button" data-budget="32k">32k</button>
        <label>Budget
          <input name="budget" value="8k" required spellcheck="false">
        </label>
      </div>
      <div class="row" role="group" aria-label="Format">
        <button class="chip" type="button" data-format="markdown" aria-pressed="true">markdown</button>
        <button class="chip" type="button" data-format="xml">xml</button>
        <button class="chip" type="button" data-format="json">json</button>
      </div>
      <div class="row">
        <button class="primary" type="submit">Pack</button>
        <p class="note">${livePack ? "A cache hit does not initialize the parser." : "Sample: sindresorhus/ky, 8k, markdown. Else run locally via CLI."}</p>
      </div>
    </form>
    <div class="error" id="error" role="alert"></div>
    <section class="result" id="result" aria-live="polite">
      <div class="stats" id="stats"></div>
      <div class="meter" aria-hidden="true"><span id="meter"></span></div>
      <div class="split">
        <div>
          <div class="toolbar"><span class="meta">why</span></div>
          <ul class="why" id="why"></ul>
        </div>
        <div>
          <div class="toolbar">
            <span class="meta" id="format-label">markdown</span>
            <button type="button" id="copy">Copy</button>
          </div>
          <pre id="pack"></pre>
        </div>
      </div>
    </section>
  </main>
  <footer>
    <a href="https://codebyben.dev">codebyben.dev</a>
    <a href="https://github.com/benslamahassen/ctxpack">benslamahassen/ctxpack</a>
  </footer>
  <script>
    var form = document.getElementById("pack-form");
    var budgetInput = form.elements.budget;
    var format = "markdown";
    var livePack = ${livePack ? "true" : "false"};
    var errorBox = document.getElementById("error");
    var resultBox = document.getElementById("result");
    var packNode = document.getElementById("pack");
    var localCli = "Live packing is off on this demo. To pack a repository, run locally via CLI: pnpm exec ctxpack . --query \\"your task\\" --budget 32k";

    function isSample() {
      return form.elements.repo.value.replace(/\\.git$/, "").replace(/\\/$/, "") === "https://github.com/sindresorhus/ky"
        && form.elements.query.value.trim() === "add retry to the http client"
        && String(budgetInput.value).trim().toLowerCase() === "8k"
        && format === "markdown";
    }

    function setPressed(selector, value, attr) {
      document.querySelectorAll(selector).forEach(function (button) {
        button.setAttribute("aria-pressed", button.getAttribute(attr) === value ? "true" : "false");
      });
    }

    document.querySelectorAll("[data-budget]").forEach(function (button) {
      button.addEventListener("click", function () {
        budgetInput.value = button.getAttribute("data-budget");
        setPressed("[data-budget]", budgetInput.value, "data-budget");
      });
    });
    document.querySelectorAll("[data-format]").forEach(function (button) {
      button.addEventListener("click", function () {
        format = button.getAttribute("data-format");
        setPressed("[data-format]", format, "data-format");
      });
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var submit = form.querySelector("button.primary");
      submit.disabled = true;
      submit.textContent = "Packing…";
      errorBox.style.display = "none";
      if (!livePack && !isSample()) {
        errorBox.textContent = localCli;
        errorBox.style.display = "block";
        resultBox.style.display = "none";
        submit.disabled = false;
        submit.textContent = "Pack";
        return;
      }
      var payload = {
        repo: form.elements.repo.value,
        query: form.elements.query.value,
        budget: budgetInput.value,
        format: format
      };
      fetch("/api/pack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (response) {
        return response.json().then(function (body) {
          return { ok: response.ok, body: body };
        });
      }).then(function (result) {
        if (!result.ok) {
          var message = result.body && result.body.error ? result.body.error.message : "Pack failed";
          errorBox.textContent = message;
          errorBox.style.display = "block";
          resultBox.style.display = "none";
          return;
        }
        renderResult(result.body);
      }).catch(function () {
        errorBox.textContent = "The pack request failed.";
        errorBox.style.display = "block";
      }).then(function () {
        submit.disabled = false;
        submit.textContent = "Pack";
      });
    });

    function renderResult(body) {
      var summary = body.result;
      resultBox.style.display = "block";
      document.getElementById("format-label").textContent = body.format;
      packNode.textContent = body.rendered || "";
      var used = summary.used;
      var budget = summary.budget;
      var ratio = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;
      document.getElementById("meter").style.width = ratio + "%";
      var stats = document.getElementById("stats");
      stats.replaceChildren();
      [
        used + " / " + budget + " " + summary.tokenCounter,
        summary.stats.includedFull + " full",
        summary.stats.includedSignature + " signatures",
        summary.files.length + " files",
        (body.sample ? "sample" : body.cached ? "cache hit" : "fetched"),
        (body.timing ? "handler " + body.timing.handlerMs + " ms" : ""),
        (body.timing ? "parse " + body.timing.parseMs + " ms" : "")
      ].forEach(function (text) {
        if (!text) return;
        var item = document.createElement("span");
        var strong = document.createElement("b");
        strong.textContent = text;
        item.appendChild(strong);
        stats.appendChild(item);
      });
      var why = document.getElementById("why");
      why.replaceChildren();
      summary.files.forEach(function (file) {
        file.symbols.forEach(function (symbol) {
          var item = document.createElement("li");
          var title = document.createElement("span");
          title.textContent = file.path + "  " + symbol.name + "  " + symbol.inclusion + "  " + symbol.tokens;
          var detail = document.createElement("small");
          detail.textContent = symbol.reason;
          item.appendChild(title);
          item.appendChild(detail);
          why.appendChild(item);
        });
      });
    }

    document.getElementById("copy").addEventListener("click", function () {
      var text = packNode.textContent || "";
      if (navigator.clipboard) navigator.clipboard.writeText(text);
    });
    if (!livePack && isSample()) form.requestSubmit();
  </script>
</body>
</html>`;
}
