"use strict";
// FAQ: simple how-to answers with a search box. TN.faq.render(box) fills a page; typing narrows the list to matching questions.
(function (root) {
  const TOPICS = [
    { title: "Getting started", items: [
      ["How do I sign in?", "On Home, tap Sign in and choose your Google account. Google asks once, then returns you to Trail Notes.", "google account login drive"],
      ["How do I link my Trail List?", "Open the menu, find the Trail List card, tap Link sheet, and paste your sheet's link. Your locations appear on Home. The sheet must be shared as \"Anyone with the link can view\".", "sheet link locations share permission private"],
      ["What if I don't have signal?", "Open the menu and tap Link a sheet offline to paste your trail list. Trails are saved on your phone. Sync when you have signal again.", "offline internet connection wifi"],
    ] },
    { title: "Working a trail", items: [
      ["How do I start a trail?", "On Home, tap a location, then tap the trail. Tap Start to begin timing.", "begin timer timing"],
      ["How do I record my answers?", "Tap the options for each question, or tap the microphone and speak. Anything missing is highlighted in the summary. Tap it to jump straight to that question.", "criteria questions summary missing highlighted yellow"],
      ["How do I use the microphone?", "Download the speech model once from the menu, using Download now on the Speech model card. After that, the microphone works without signal.", "voice speech talk dictate model download"],
      ["How do I add a POI?", "On the trail, tap + next to POIs and choose the type. Add a name or note if it helps.", "point of interest campsite viewpoint"],
      ["How do I add a POI that isn't on a trail?", "Open the menu and tap Create off-trail POI. It is filed with the trail closest in time to when you added it.", "off trail poi"],
      ["How do I finish a trail?", "Tap Completed at the bottom of the trail. If you could not finish it, tap Not completed instead.", "complete done abandon not completed finish"],
      ["I finished a trail by mistake. Can I undo it?", "Yes. Open the trail and tap Reopen this trail.", "reopen undo mistake wrong"],
    ] },
    { title: "Syncing", items: [
      ["How do I sync my trails?", "On Home, tap Sync. Finished trails upload to the Trail Notes folder in your Google Drive.", "upload send drive"],
      ["How do I know my trails synced?", "The Sync card shows when you last synced. To see the files, open the menu and tap View in Drive. Each trail is named with its number and name.", "confirm check last synced view drive files"],
      ["Why does it say Nothing to sync?", "No finished trails are waiting. Only trails marked Completed or Not completed are sent.", "nothing to sync up to date"],
    ] },
    { title: "Menu and account", items: [
      ["How do I update the app?", "A pop-up appears when a new version is ready. Tap Yes. You can also tap the version number at the bottom of the menu to check.", "version new update latest install"],
      ["How do I plan a trip?", "Open the menu and tap Plan a trip. Enter your ZIP code, the days you can work, and your travel hours, then save. Your manager uses it to assign you a zone.", "zone zip code days travel hours assigned"],
      ["What is Nearby scouts?", "It shows scouts who have joined on a map. The first time, you choose Join or Maybe later. Public shows your exact location, name and contact to other joined scouts. Private shows only a spot within about 20 miles. Offline shows nothing. You can change it any time.", "nearby map location public private offline join share"],
      ["What is the Hall of Scouts?", "It ranks scouts on the team in several categories. Your numbers update when you sync.", "hall rank ranking scores leaderboard high scores"],
      ["Why do I need an account?", "You create one account the first time you use the Hall, Plan a trip or Nearby scouts. It needs your first and last name and your agreement to the Terms and Privacy Policy. You only do it once.", "register sign up create account name terms"],
      ["What are trail credits?", "The first 10 trails are free. After that, each completed trail uses one trail credit. Tap the credits chip at the top of the menu to buy a pack. If you run out while offline, you can finish a few more trails and top up when you have signal.", "credits pay payment buy pack price cost free"],
      ["Which trails use a credit?", "A trail uses one credit when you mark it Completed. A trail you could not finish uses none, unless you drove at least 0.55 miles, which counts as Completed.", "credit count completed not completed partial closed"],
      ["How do I change the theme?", "Open the menu and tap Theme. Choose Black & White, Forest Green or Desert Dusk, and switch between night and day with the toggle.", "color dark light mode appearance"],
      ["How do I sign out?", "Open the menu and tap Sign out in the Google Drive card.", "log out account"],
      ["Something isn't working. What should I do?", "Open the menu and tap Report bug. Describe what happened and send it.", "bug problem error report help"],
    ] },
  ];

  const words = (t) => String(t).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);
  function score(item, q) {
    const ws = words(q); if (!ws.length) return 1;
    const qText = item[0].toLowerCase(), rest = `${item[1]} ${item[2]}`.toLowerCase();
    let s = 0;
    for (const w of ws) { if (qText.includes(w)) s += 3; else if (rest.includes(w)) s += 1; else return 0; }   // every word has to appear somewhere
    return s;
  }
  function search(q) {
    const out = [];
    for (const t of TOPICS) for (const it of t.items) { const s = score(it, q); if (s) out.push({ topic: t.title, q: it[0], a: it[1], score: s }); }
    return out.sort((a, b) => b.score - a.score);
  }

  function render(box) {
    const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const input = mk("input", "faq-search"); input.type = "search"; input.placeholder = "Type your question"; input.autocomplete = "off"; input.setAttribute("aria-label", "Search the FAQ");
    const list = mk("div", "faq-list");
    const item = (q, a, open) => {
      const d = mk("details", "faq-item"); d.open = !!open;
      d.append(mk("summary", "", q), mk("p", "", a));
      return d;
    };
    const paint = () => {
      list.textContent = "";
      const q = input.value.trim();
      if (!q) {
        for (const t of TOPICS) { list.append(mk("h3", "faq-topic", t.title)); for (const it of t.items) list.append(item(it[0], it[1], false)); }
        return;
      }
      const hits = search(q);
      if (!hits.length) { list.append(mk("p", "plan-sub", "No answer found. Try different words, or open the menu and tap Report bug to ask us.")); return; }
      hits.forEach((h, i) => list.append(item(h.q, h.a, i === 0)));   // the best match opens
    };
    input.addEventListener("input", paint);
    box.replaceChildren(mk("h2", "", "FAQ"), mk("p", "plan-sub", "Type a question, or browse the topics below."), input, list);
    paint();
  }

  (root.TN = root.TN || {}).faq = { render, search, TOPICS };
})(typeof self !== "undefined" ? self : globalThis);
