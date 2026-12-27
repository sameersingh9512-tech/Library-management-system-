const today = new Date();
  const iso = d => {
    const date = new Date(d);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const shiftDay = (base, amount) => {
    const d = new Date(base);
    d.setDate(d.getDate() + amount);
    return iso(d);
  };
  const shiftMonth = (base, amount) => {
    const d = new Date(base);
    d.setMonth(d.getMonth() + amount);
    return iso(d);
  };
  const pretty = value => value ? new Date(value + "T12:00:00").toLocaleDateString(undefined, {year:"numeric", month:"short", day:"numeric"}) : "—";
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }

  let books = [];
  let members = [];
  let loans = [];
  let holds = [];
  let reviews = [];
  let activity = [];
  let settings = { finePerDay: 1, maxRenewals: 2, dueSoonDays: 3 };
  let role = "librarian";
  let bookView = "table";
  let bookSort = { key: "title", dir: 1 };
  let editingBookId = null;
  let editingMemberId = null;
  // Where is the Python API? Same-origin when served by backend/server.py on :5500,
  // otherwise the local API (works from VS Code Go Live on any port).
  // Override with ?api=http://127.0.0.1:5500 if needed.
  const apiBaseUrl = new URLSearchParams(location.search).get("api")
    || (location.port === "5500" ? "" : "http://127.0.0.1:5500");

  function setApiStatus(state, text) {
    const el = document.getElementById("apiStatus");
    if (!el) return;
    el.dataset.state = state;
    el.title = text;
    el.innerHTML = `<span class="dot"></span><span>${escapeHtml(text)}</span>`;
  }

  // ===== Auto-reconnect =====
  // If the page loads before the Python API is up (e.g. Go Live opened while
  // the VS Code auto-task is still starting "python backend/server.py"),
  // poll its health endpoint and load the data the moment it comes online —
  // no manual reload needed.
  let apiWatchTimer = null;
  let apiWatchBusy = false;
  function stopApiWatch() {
    if (apiWatchTimer) { clearInterval(apiWatchTimer); apiWatchTimer = null; }
    apiWatchBusy = false;
  }
  async function apiIsOnline() {
    try {
      const response = await fetch(`${apiBaseUrl}/api/health`, { cache: "no-store" });
      return response.ok;
    } catch (error) {
      return false;
    }
  }
  function startApiWatch() {
    if (apiWatchTimer) return; // already watching
    setApiStatus("offline", `API offline — retrying "python backend/server.py" every 2s…`);
    apiWatchTimer = setInterval(async () => {
      if (apiWatchBusy) return;
      apiWatchBusy = true;
      try {
        if (await apiIsOnline()) {
          stopApiWatch();
          await refreshData(); // its success path keeps the watcher off
          showToast("API is online — reconnected.", "success");
        }
      } catch (error) {
        startApiWatch(); // refreshData's own catch usually restarts it; this is a no-op if so
      } finally {
        apiWatchBusy = false;
      }
    }, 2000);
  }

  // ===== UI feedback: toast notifications, ripple, top progress bar =====
  (function ensureFeedbackUi() {
    if (!document.getElementById("toastWrap")) {
      const wrap = document.createElement("div");
      wrap.className = "toast-wrap"; wrap.id = "toastWrap";
      document.body.appendChild(wrap);
    }
    if (!document.getElementById("topProgress")) {
      const bar = document.createElement("div");
      bar.id = "topProgress"; bar.innerHTML = '<div class="bar"></div>';
      document.body.appendChild(bar);
    }
  })();

  const TOAST_ICONS = { success: "✓", error: "⚠", info: "ℹ" };
  function showToast(message, type) {
    type = type || "info";
    const wrap = document.getElementById("toastWrap");
    if (!wrap) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.innerHTML = `<span class="toast-icon">${TOAST_ICONS[type] || TOAST_ICONS.info}</span><span>${escapeHtml(message)}</span>`;
    wrap.appendChild(el);
    const dismiss = () => {
      if (!el.parentNode) return;
      el.classList.add("hide");
      setTimeout(() => el.remove(), 300);
    };
    el.addEventListener("click", dismiss);
    setTimeout(dismiss, 3200);
    // Keep at most 3 toasts stacked.
    while (wrap.children.length > 3) wrap.firstElementChild.remove();
  }

  // Ripple effect on any .btn click.
  document.addEventListener("pointerdown", e => {
    const btn = e.target.closest && e.target.closest(".btn");
    if (!btn || btn.disabled) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement("span");
    ripple.className = "ripple";
    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 600);
  });

  function startProgress() {
    const bar = document.getElementById("topProgress");
    if (bar) bar.classList.add("active");
  }
  function stopProgress() {
    const bar = document.getElementById("topProgress");
    if (bar) bar.classList.remove("active");
  }

  async function apiRequest(path, payload, method) {
    const options = payload === undefined && !method ? {} : {
      method: method || "POST",
      headers:{"Content-Type":"application/json"},
      body: payload === undefined ? undefined : JSON.stringify(payload)
    };
    let response;
    try {
      response = await fetch(`${apiBaseUrl}${path}`, options);
    } catch (error) {
      setApiStatus("offline", `API offline — is "python backend/server.py" running? (${apiBaseUrl || "same origin"}/api/health) — auto-retrying…`);
      startApiWatch();
      throw new Error(`Cannot reach the library API at ${apiBaseUrl || location.origin}. The page now checks for it automatically and will reconnect as soon as the backend is up (VS Code starts it via "python backend/ensure_api.py"; or run "python backend/server.py" yourself).`);
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The request could not be completed.");
    return result;
  }

  async function refreshData() {
    setApiStatus("checking", "Connecting…");
    startProgress();
    try {
      const data = await apiRequest("/api/state");
      books = data.books;
      members = data.members;
      loans = data.loans;
      holds = data.holds || [];
      reviews = data.reviews || [];
      activity = data.activity || [];
      settings = data.settings || settings;
      setApiStatus("online", `Connected · ${apiBaseUrl || location.origin}`);
      stopApiWatch();
      renderAll();
    } catch (error) {
      setApiStatus("offline", `API offline — is "python backend/server.py" running? (auto-retrying…)`);
      startApiWatch();
      throw error;
    } finally {
      stopProgress();
    }
  }

  function setRole(next) {
    role = next;
    document.getElementById("roleLibrarian").classList.toggle("active", role === "librarian");
    document.getElementById("roleMember").classList.toggle("active", role === "member");
    document.querySelectorAll(".librarian-only").forEach(el => { el.style.display = role === "librarian" ? "" : "none"; });
    renderAll();
  }

  function bookById(id) { return books.find(b => b.id === Number(id)); }
  function memberById(id) { return members.find(member => member.id === Number(id)); }
  function availableCount(book) {
    return book.copies - loans.filter(l => l.bookId === book.id && !l.returned).length;
  }
  function loanStatus(loan) {
    if (loan.returned) return "Returned";
    return loan.due < iso(today) ? "Overdue" : "Active";
  }
  function statusBadge(status) {
    const cls = status === "Overdue" ? "overdue" : status === "Returned" ? "returned" : "";
    return `<span class="badge ${cls}">${status}</span>`;
  }
  function showSection(id) {
    document.querySelectorAll(".section").forEach(s => s.classList.toggle("active", s.id === id));
    document.querySelectorAll(".nav-button").forEach(b => b.classList.toggle("active", b.dataset.target === id));
    if (id === "reports") renderReports();
  }
  document.querySelectorAll(".nav-button").forEach(b => b.addEventListener("click", () => showSection(b.dataset.target)));
  document.getElementById("todayLabel").textContent = today.toLocaleDateString(undefined, {weekday:"short", year:"numeric", month:"long", day:"numeric"});

  function money(n) { return `$${Number(n || 0).toFixed(2)}`; }
  function fineBadge(fine) { return `<span class="fine${fine > 0 ? "" : " zero"}">${money(fine)}</span>`; }
  function starRow(rating, count) {
    const full = Math.round(Number(rating) || 0);
    let out = "";
    for (let i = 1; i <= 5; i++) out += `<span class="${i <= full ? "" : "off"}">★</span>`;
    return `<span class="stars">${out}</span> <span class="subtext">${Number(rating || 0).toFixed(1)}${count ? ` (${count})` : ""}</span>`;
  }
  function coverHtml(book, cls) {
    if (book.cover) return `<img class="${cls || "cover"}" src="${escapeHtml(book.cover)}" alt="" loading="lazy" onerror="this.outerHTML=coverFallback('${escapeHtml(book.title)}','${cls || "cover"}')">`;
    return coverFallback(book.title, cls);
  }
  function coverFallback(title, cls) {
    const letter = escapeHtml((title || "?").trim().charAt(0).toUpperCase() || "?");
    return `<span class="cover-fallback ${cls || ""}">${letter}</span>`;
  }
  function emailHtml(email) {
    if (!email) return `<span class="subtext">—</span>`;
    return `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`;
  }
  function linkHtml(url, label) {
    if (!url) return `<span class="subtext">—</span>`;
    let host = url;
    try { host = new URL(url).hostname; } catch (e) { /* keep raw url as label */ }
    return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label || host || url)} <span aria-hidden="true">↗</span></a>`;
  }

  function renderDashboard() {
    const active = loans.filter(l => !l.returned).length;
    const overdueLoans = loans.filter(l => loanStatus(l) === "Overdue");
    const totalCopies = books.reduce((n,b) => n + b.copies, 0);
    const totalFines = loans.filter(l => !l.returned).reduce((n, l) => n + Number(l.fine || 0), 0);
    const dueSoon = loans.filter(l => !l.returned && loanStatus(l) !== "Overdue" && l.due <= shiftDay(today, settings.dueSoonDays)).length;
    const activeHoldCount = holds.filter(h => !h.fulfilled).length;
    document.getElementById("summaryCards").innerHTML = [
      ["Titles in collection", books.length, "Unique book titles"],
      ["Total copies", totalCopies, "Across all titles"],
      ["Currently borrowed", active, `${dueSoon} due within ${settings.dueSoonDays} days`],
      ["Overdue books", overdueLoans.length, `${money(totalFines)} fines outstanding`]
    ].map(c => `<div class="card"><div class="card-label">${c[0]}</div><div class="card-value">${c[1]}</div><div class="card-note">${c[2]}</div></div>`).join("");

    document.getElementById("inventorySnapshot").innerHTML = books.slice(0,5).map(b => {
      const avail = availableCount(b);
      return `<div style="display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #edf0f5">
        <span><strong>${escapeHtml(b.title)}</strong><br><span class="subtext">${escapeHtml(b.category)}</span></span>
        <span class="subtext">${avail} / ${b.copies} available</span></div>`;
    }).join("");

    const recent = [...loans].sort((a,b) => b.borrowed.localeCompare(a.borrowed)).slice(0,5);
    document.getElementById("recentLoans").innerHTML = recent.map(l => {
      const b = bookById(l.bookId);
      return `<tr><td><span class="book-title">${escapeHtml(b?.title || "Removed book")}</span></td><td>${escapeHtml(l.member)}</td><td>${pretty(l.borrowed)}</td><td>${pretty(l.due)}</td><td>${statusBadge(loanStatus(l))}</td></tr>`;
    }).join("") || `<tr><td colspan="5" class="empty">No loans yet.</td></tr>`;
    drawMonthlyChart("dashboardChart", loans);

    const attention = [...loans].filter(l => !l.returned && (loanStatus(l) === "Overdue" || l.due <= shiftDay(today, settings.dueSoonDays)))
      .sort((a, b) => a.due.localeCompare(b.due)).slice(0, 6);
    document.getElementById("dueSoonTable").innerHTML = attention.map(l => {
      const b = bookById(l.bookId);
      return `<tr><td><span class="book-title">${escapeHtml(b?.title || "Removed book")}</span></td><td>${escapeHtml(l.member)}</td><td>${pretty(l.due)}</td><td>${statusBadge(loanStatus(l))}</td><td>${fineBadge(l.fine)}</td></tr>`;
    }).join("") || `<tr><td colspan="5" class="empty">Nothing due soon. All clear! 🎉</td></tr>`;

    const finesByMember = {};
    loans.filter(l => !l.returned && Number(l.fine) > 0).forEach(l => {
      finesByMember[l.member] = (finesByMember[l.member] || 0) + Number(l.fine);
    });
    const defaulters = Object.entries(finesByMember).sort((a, b) => b[1] - a[1]).slice(0, 5);
    document.getElementById("defaulterList").innerHTML = defaulters.length ? defaulters.map(([name, total]) =>
      `<div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #edf0f5"><span>${escapeHtml(name)}</span><strong class="fine">${money(total)}</strong></div>`
    ).join("") : `<p class="empty">No outstanding fines.</p>`;

    const catCounts = {};
    loans.forEach(l => {
      const b = bookById(l.bookId);
      const cat = b ? (b.category || "Uncategorized") : "Removed";
      catCounts[cat] = (catCounts[cat] || 0) + 1;
    });
    const topCats = Object.entries(catCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxCat = topCats.length ? topCats[0][1] : 1;
    document.getElementById("popularCategories").innerHTML = topCats.length ? topCats.map(([cat, n]) =>
      `<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;font-size:13px"><span>${escapeHtml(cat)}</span><strong>${n}</strong></div><div style="height:7px;background:#eef1f6;border-radius:99px;margin-top:4px"><div style="height:7px;width:${Math.round(n / maxCat * 100)}%;background:var(--blue);border-radius:99px"></div></div></div>`
    ).join("") : `<p class="empty">No loan activity yet.</p>`;

    document.getElementById("activityFeed").innerHTML = activity.slice(0, 8).map(a =>
      `<div class="feed-item">${escapeHtml(a.detail || a.kind)}<br><span class="when">${pretty(a.created)} · ${escapeHtml(a.kind.replace(/_/g, " "))}</span></div>`
    ).join("") || `<p class="empty">No activity yet — add a book or check one out.</p>`;
    void activeHoldCount;
  }

  function allCategories() {
    const seen = new Map();
    books.forEach(b => {
      const name = (b.category || "Uncategorized").trim() || "Uncategorized";
      seen.set(name.toLowerCase(), name);
    });
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }

  function selectedCategory() {
    return document.getElementById("bookCategoryFilter").value;
  }

  function renderCategoryControls() {
    const select = document.getElementById("bookCategoryFilter");
    const current = select.value;
    const cats = allCategories();
    select.innerHTML = `<option value="">All categories (${books.length})</option>` + cats.map(c => {
      const n = books.filter(b => (b.category || "Uncategorized") === c).length;
      return `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${n})</option>`;
    }).join("");
    if (cats.includes(current)) select.value = current; else select.value = "";
    const active = select.value;
    document.getElementById("categoryPills").innerHTML =
      `<button class="pill${!active ? " active" : ""}" data-cat="">All <span class="count">(${books.length})</span></button>` +
      cats.map(c => {
        const n = books.filter(b => (b.category || "Uncategorized") === c).length;
        return `<button class="pill${active === c ? " active" : ""}" data-cat="${escapeHtml(c)}">${escapeHtml(c)} <span class="count">(${n})</span></button>`;
      }).join("");
    document.querySelectorAll("#categoryPills .pill").forEach(btn => {
      btn.addEventListener("click", () => {
        document.getElementById("bookCategoryFilter").value = btn.dataset.cat;
        renderBooks();
      });
    });
  }

  function setBookView(view) {
    bookView = view;
    document.getElementById("viewTableBtn").classList.toggle("active", view === "table");
    document.getElementById("viewGridBtn").classList.toggle("active", view === "grid");
    renderBooks();
  }

  function renderBooks() {
    renderCategoryControls();
    const q = document.getElementById("bookSearch").value.toLowerCase().trim();
    const cat = selectedCategory();
    const availFilter = document.getElementById("bookAvailFilter").value;
    let list = books.filter(b => {
      const matchesText = `${b.title} ${b.author} ${b.category} ${b.shelf || ""} ${b.isbn || ""}`.toLowerCase().includes(q);
      const matchesCat = !cat || (b.category || "Uncategorized") === cat;
      const avail = availableCount(b);
      const matchesAvail = !availFilter || (availFilter === "available" && avail > 0)
        || (availFilter === "low" && avail > 0 && avail < 2) || (availFilter === "out" && avail === 0);
      return matchesText && matchesCat && matchesAvail;
    });
    const key = bookSort.key, dir = bookSort.dir;
    list = [...list].sort((a, b) => {
      const va = key === "rating" ? (a.rating || 0) : a[key];
      const vb = key === "rating" ? (b.rating || 0) : b[key];
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va ?? "").localeCompare(String(vb ?? "")) * dir;
    });
    const canEdit = role === "librarian";
    document.getElementById("booksTableWrap").hidden = bookView !== "table";
    document.getElementById("booksGrid").hidden = bookView !== "grid";
    document.getElementById("booksTable").innerHTML = list.map(b => {
      const avail = availableCount(b);
      const queue = holds.filter(h => h.bookId === b.id && !h.fulfilled).length;
      const actions = canEdit
        ? `<button class="btn small" onclick="openBookHistory(${b.id})">History</button> <button class="btn small" onclick="editBook(${b.id})">Edit</button> <button class="btn small danger" onclick="deleteBook(${b.id})">Delete</button>`
        : `<button class="btn small" onclick="openBookHistory(${b.id})">Details</button> <button class="btn small" onclick="quickHold(${b.id})">Hold</button>`;
      return `<tr><td>${coverHtml(b)} <span class="book-title">${escapeHtml(b.title)}</span>${b.url ? ` <a class="book-link" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(b.url)}">🔗</a>` : ""}</td>`
        + `<td>${escapeHtml(b.author)}</td><td>${escapeHtml(b.category)}</td><td>${starRow(b.rating, b.ratingCount)}</td>`
        + `<td>${escapeHtml(b.shelf || "—")}</td><td>${b.copies}</td>`
        + `<td>${avail}${queue ? ` <span class="subtext">(${queue} waiting)</span>` : ""}</td>`
        + `<td class="no-print" style="white-space:nowrap">${actions}</td></tr>`;
    }).join("") || `<tr><td colspan="8" class="empty">No matching books found.</td></tr>`;
    document.getElementById("booksGrid").innerHTML = list.map(b => {
      const avail = availableCount(b);
      const actions = canEdit
        ? `<button class="btn small" onclick="editBook(${b.id})">Edit</button><button class="btn small" onclick="openBookHistory(${b.id})">History</button>`
        : `<button class="btn small primary" onclick="quickHold(${b.id})">Place hold</button><button class="btn small" onclick="openBookHistory(${b.id})">Details</button>`;
      return `<div class="book-card">${coverHtml(b, "")}<h4>${escapeHtml(b.title)}</h4>`
        + `<span class="subtext">${escapeHtml(b.author)} · ${escapeHtml(b.category)}</span>${starRow(b.rating, b.ratingCount)}`
        + `<span class="subtext">${avail} / ${b.copies} available${b.shelf ? ` · Shelf ${escapeHtml(b.shelf)}` : ""}</span>`
        + (b.url ? `<span class="subtext book-link">${linkHtml(b.url)}</span>` : "")
        + `<div class="button-row no-print">${actions}</div></div>`;
    }).join("") || `<p class="empty">No matching books found.</p>`;
    return;
  }
  function bookFormData() {
    return {
      title: document.getElementById("bookTitle").value.trim(),
      author: document.getElementById("bookAuthor").value.trim(),
      category: document.getElementById("bookCategory").value,
      copies: Number(document.getElementById("bookCopies").value),
      shelf: document.getElementById("bookShelf").value.trim(),
      isbn: document.getElementById("bookIsbn").value.trim(),
      cover: document.getElementById("bookCover").value.trim(),
      url: document.getElementById("bookUrl").value.trim(),
      description: document.getElementById("bookDescription").value.trim()
    };
  }

  function editBook(id) {
    const b = bookById(id);
    if (!b) return;
    editingBookId = id;
    document.getElementById("bookModalTitle").textContent = "Edit book";
    document.getElementById("bookSubmitBtn").textContent = "Save changes";
    document.getElementById("bookTitle").value = b.title;
    document.getElementById("bookAuthor").value = b.author;
    document.getElementById("bookCategory").value = b.category;
    document.getElementById("bookCopies").value = b.copies;
    document.getElementById("bookShelf").value = b.shelf || "";
    document.getElementById("bookIsbn").value = b.isbn || "";
    document.getElementById("bookCover").value = b.cover || "";
    document.getElementById("bookUrl").value = b.url || "";
    document.getElementById("bookDescription").value = b.description || "";
    openModal("bookModal");
  }

  function resetBookForm() {
    editingBookId = null;
    document.getElementById("bookModalTitle").textContent = "Add a book";
    document.getElementById("bookSubmitBtn").textContent = "Add book";
  }

  async function deleteBook(id) {
    const b = bookById(id);
    if (!b || !window.confirm(`Delete "${b.title}"? This cannot be undone.`)) return;
    try { await apiRequest(`/api/books/${id}`, undefined, "DELETE"); await refreshData(); showToast(`"${b.title}" deleted.`, "info"); }
    catch (error) { window.alert(error.message); }
  }

  function openBookHistory(id) {
    const b = bookById(id);
    if (!b) return;
    const bookReviews = reviews.filter(r => r.bookId === b.id);
    document.getElementById("bookHistoryTitle").textContent = b.title;
    document.getElementById("bookHistoryDetail").innerHTML =
      `<p class="notice">${coverHtml(b)} <strong>${escapeHtml(b.author)}</strong> · ${escapeHtml(b.category)} · Shelf ${escapeHtml(b.shelf || "—")} · ISBN ${escapeHtml(b.isbn || "—")}<br>${starRow(b.rating, b.ratingCount)} · ${availableCount(b)} / ${b.copies} available${b.url ? `<br>More info: ${linkHtml(b.url)}` : ""}${b.description ? `<br>${escapeHtml(b.description)}` : ""}` +
      (bookReviews.length ? `<br><br><strong>Reviews:</strong><br>` + bookReviews.slice(0, 3).map(r => `★${r.stars} ${escapeHtml(r.member)}: ${escapeHtml(r.comment || "—")}`).join("<br>") : "") + `</p>`;
    const history = loans.filter(l => l.bookId === b.id).sort((a, c) => c.borrowed.localeCompare(a.borrowed));
    document.getElementById("bookHistoryTable").innerHTML = history.map(l =>
      `<tr><td>${escapeHtml(l.member)}</td><td>${pretty(l.borrowed)}</td><td>${pretty(l.due)}</td><td>${pretty(l.returned)}</td><td>${statusBadge(loanStatus(l))}</td></tr>`
    ).join("") || `<tr><td colspan="5" class="empty">No borrowing history yet.</td></tr>`;
    openModal("bookHistoryModal");
  }



  function renderMembers() {
    const query = document.getElementById("memberSearch").value.toLowerCase().trim();
    const list = members.filter(member => `${member.name} ${member.email || ""}`.toLowerCase().includes(query));
    const canEdit = role === "librarian";
    document.getElementById("membersTable").innerHTML = list.map(member => {
      const history = loans.filter(loan => loan.member === member.name);
      const outCount = history.filter(loan => !loan.returned).length;
      const fines = history.filter(loan => !loan.returned).reduce((n, l) => n + Number(l.fine || 0), 0);
      const actions = canEdit ? `<button class="btn small" onclick="editMember(${member.id})">Edit</button> <button class="btn small danger" onclick="deleteMember(${member.id})">Delete</button>` : "—";
      return `<tr><td><span class="book-title">${escapeHtml(member.name)}</span></td><td>${emailHtml(member.email)}</td>
        <td>${history.length}</td><td>${outCount}</td><td>${fineBadge(fines)}</td>
        <td class="no-print"><button class="btn small" onclick="openMemberHistory(${member.id})">View history</button></td>
        <td class="no-print" style="white-space:nowrap">${actions}</td></tr>`;
    }).join("") || `<tr><td colspan="7" class="empty">No members found.</td></tr>`;
  }

  function editMember(id) {
    const m = memberById(id);
    if (!m) return;
    editingMemberId = id;
    document.getElementById("memberModalTitle").textContent = "Edit member";
    document.getElementById("memberName").value = m.name;
    document.getElementById("memberEmail").value = m.email || "";
    document.querySelector("#memberForm .btn.primary").textContent = "Save changes";
    openModal("memberModal");
  }

  function resetMemberForm() {
    editingMemberId = null;
    document.getElementById("memberModalTitle").textContent = "Add a member";
    document.querySelector("#memberForm .btn.primary").textContent = "Add member";
  }

  async function deleteMember(id) {
    const m = memberById(id);
    if (!m || !window.confirm(`Delete member "${m.name}"?`)) return;
    try { await apiRequest(`/api/members/${id}`, undefined, "DELETE"); await refreshData(); showToast(`Member "${m.name}" deleted.`, "info"); }
    catch (error) { window.alert(error.message); }
  }

  function openMemberHistory(id) {
    const member = memberById(id);
    if (!member) return;
    document.getElementById("memberHistoryTitle").textContent = `${member.name}${member.email ? ` · ${member.email}` : ""} · borrowing history`;
    const history = [...loans].filter(loan => loan.member === member.name).sort((a,b) => b.borrowed.localeCompare(a.borrowed));
    document.getElementById("memberHistoryTable").innerHTML = history.map(loan => {
      const book = bookById(loan.bookId);
      return `<tr><td>${escapeHtml(book?.title || "Removed book")}</td><td>${pretty(loan.borrowed)}</td><td>${pretty(loan.due)}</td><td>${pretty(loan.returned)}</td><td>${statusBadge(loanStatus(loan))}</td></tr>`;
    }).join("") || `<tr><td colspan="5" class="empty">No borrowing history yet.</td></tr>`;
    openModal("memberHistoryModal");
  }

  function renderLoans() {
    const filter = document.getElementById("loanStatusFilter").value;
    let list = [...loans].sort((a,b) => b.borrowed.localeCompare(a.borrowed));
    if (filter === "active") list = list.filter(l => !l.returned && loanStatus(l) === "Active");
    if (filter === "overdue") list = list.filter(l => loanStatus(l) === "Overdue");
    if (filter === "returned") list = list.filter(l => !!l.returned);
    if (filter === "duesoon") list = list.filter(l => !l.returned && loanStatus(l) !== "Overdue" && l.due <= shiftDay(today, settings.dueSoonDays));
    const canEdit = role === "librarian";
    document.getElementById("loansTable").innerHTML = list.map(l => {
      const b = bookById(l.bookId), status = loanStatus(l);
      const renewsLeft = settings.maxRenewals - (l.renewals || 0);
      const action = l.returned ? "—" : canEdit
        ? `<button class="btn small" onclick="returnBook(${l.id})">Return</button> <button class="btn small" onclick="renewLoan(${l.id})"${renewsLeft <= 0 ? " disabled" : ""}>Renew</button>`
        : `<button class="btn small" onclick="renewLoan(${l.id})"${renewsLeft <= 0 ? " disabled" : ""}>Renew</button>`;
      return `<tr><td><span class="book-title">${escapeHtml(b?.title || "Removed book")}</span></td>
        <td>${escapeHtml(l.member)}</td><td>${pretty(l.borrowed)}</td><td>${pretty(l.due)}</td>
        <td>${statusBadge(status)}</td><td>${fineBadge(l.fine)}</td><td>${l.renewals || 0}/${settings.maxRenewals}</td>
        <td class="no-print" style="white-space:nowrap">${action}</td></tr>`;
    }).join("") || `<tr><td colspan="8" class="empty">No loans match this filter.</td></tr>`;
  }

  async function renewLoan(id) {
    try { await apiRequest(`/api/loans/${id}/renew`, {}); await refreshData(); showToast("Loan renewed successfully.", "success"); }
    catch (error) { window.alert(error.message); }
  }
  function renderHolds() {
    const queue = holds.filter(h => !h.fulfilled);
    document.getElementById("holdsTable").innerHTML = holds.map(h => {
      const b = bookById(h.bookId);
      const pos = queue.filter(x => x.bookId === h.bookId).findIndex(x => x.id === h.id) + 1;
      return `<tr><td>${h.fulfilled ? "—" : `#${pos}`}</td>
        <td><span class="book-title">${escapeHtml(b?.title || "Removed book")}</span></td>
        <td>${escapeHtml(h.member)}</td><td>${pretty(h.placed)}</td>
        <td>${h.fulfilled ? statusBadge("Returned") : `<span class="badge">Waiting</span>`}</td>
        <td class="no-print">${h.fulfilled ? "—" : `<button class="btn small danger" onclick="cancelHold(${h.id})">Cancel</button>`}</td></tr>`;
    }).join("") || `<tr><td colspan="6" class="empty">No holds placed.</td></tr>`;
  }

  async function cancelHold(id) {
    if (!window.confirm("Cancel this hold?")) return;
    try { await apiRequest(`/api/holds/${id}`, undefined, "DELETE"); await refreshData(); showToast("Hold cancelled.", "info"); }
    catch (error) { window.alert(error.message); }
  }

  async function quickHold(bookId) {
    if (!members.length) { window.alert("No members registered yet."); return; }
    const choices = members.map((m, i) => `${i + 1}. ${m.name}`).join("\n");
    const idx = Number(window.prompt(`Place a hold for which member?\n${choices}\n\nEnter number:`)) - 1;
    if (!members[idx]) return;
    try {
      await apiRequest("/api/holds", { bookId, memberId: members[idx].id });
      await refreshData();
      showToast(`Hold placed for ${members[idx].name}.`, "success");
    } catch (error) { window.alert(error.message); }
  }

  function renderReviews() {
    const canEdit = role === "librarian";
    document.getElementById("reviewsTable").innerHTML = reviews.map(r => {
      const b = bookById(r.bookId);
      return `<tr><td><span class="book-title">${escapeHtml(b?.title || "Removed book")}</span></td>
        <td>${escapeHtml(r.member)}</td><td>${starRow(r.stars, 0)}</td>
        <td>${escapeHtml(r.comment || "—")}</td><td>${pretty(r.created)}</td>
        <td class="no-print">${canEdit ? `<button class="btn small danger" onclick="deleteReview(${r.id})">Delete</button>` : "—"}</td></tr>`;
    }).join("") || `<tr><td colspan="6" class="empty">No reviews yet.</td></tr>`;
  }

  async function deleteReview(id) {
    if (!window.confirm("Delete this review?")) return;
    try { await apiRequest(`/api/reviews/${id}`, undefined, "DELETE"); await refreshData(); showToast("Review deleted.", "info"); }
    catch (error) { window.alert(error.message); }
  }

  function renderPortal() {
    const select = document.getElementById("portalMember");
    const current = Number(select.value) || members[0]?.id;
    select.innerHTML = members.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("");
    if (current && members.some(m => m.id === current)) select.value = current;
    const memberId = Number(select.value);
    const mine = loans.filter(l => l.memberId === memberId).sort((a, b) => a.due.localeCompare(b.due));
    const activeMine = mine.filter(l => !l.returned);
    const fines = activeMine.reduce((n, l) => n + Number(l.fine || 0), 0);
    document.getElementById("portalSummary").innerHTML = [
      ["Active loans", activeMine.length, "Currently checked out"],
      ["Fines due", money(fines), `$${settings.finePerDay}/day per overdue book`],
      ["Total borrowed", mine.length, "All time"]
    ].map(c => `<div class="card"><div class="card-label">${c[0]}</div><div class="card-value">${c[1]}</div><div class="card-note">${c[2]}</div></div>`).join("");
    document.getElementById("portalTable").innerHTML = mine.map(l => {
      const b = bookById(l.bookId);
      const renewsLeft = settings.maxRenewals - (l.renewals || 0);
      return `<tr><td><span class="book-title">${escapeHtml(b?.title || "Removed book")}</span><br><span class="subtext">${escapeHtml(b?.author || "")}</span></td>
        <td>${pretty(l.borrowed)}</td><td>${pretty(l.due)}</td><td>${statusBadge(loanStatus(l))}</td><td>${fineBadge(l.fine)}</td>
        <td class="no-print">${l.returned ? "—" : `<button class="btn small" onclick="renewLoan(${l.id})"${renewsLeft <= 0 ? " disabled" : ""}>Renew</button>`}</td></tr>`;
    }).join("") || `<tr><td colspan="6" class="empty">No loans for this member.</td></tr>`;
  }



  function renderReports() {
    const from = document.getElementById("fromDate").value;
    const to = document.getElementById("toDate").value;
    const filtered = loans.filter(l => (!from || l.borrowed >= from) && (!to || l.borrowed <= to));
    const borrowedCount = filtered.length;
    const returnedCount = filtered.filter(l => l.returned).length;
    const overdueCount = filtered.filter(l => loanStatus(l) === "Overdue").length;
    const outstanding = filtered.filter(l => !l.returned).length;
    const finesTotal = filtered.reduce((n, l) => n + Number(l.fine || 0), 0);
    document.getElementById("reportCards").innerHTML = [
      ["Loans", borrowedCount],["Returned", returnedCount],["Still out", outstanding],["Overdue", overdueCount],["Fines", money(finesTotal)]
    ].map(c => `<div class="card"><div class="card-label">${c[0]}</div><div class="card-value">${c[1]}</div><div class="card-note">In selected date range</div></div>`).join("");

    document.getElementById("reportRangeLabel").textContent = `${from ? pretty(from) : "All dates"} – ${to ? pretty(to) : "Today"}`;
    document.getElementById("reportTable").innerHTML = [...filtered].sort((a,b) => b.borrowed.localeCompare(a.borrowed)).map(l => {
      const b = bookById(l.bookId);
      return `<tr><td>${escapeHtml(b?.title || "Removed book")}</td><td>${escapeHtml(l.member)}</td><td>${pretty(l.borrowed)}</td><td>${pretty(l.due)}</td><td>${pretty(l.returned)}</td><td>${statusBadge(loanStatus(l))}</td><td>${fineBadge(l.fine)}</td></tr>`;
    }).join("") || `<tr><td colspan="7" class="empty">No loans found in this date range.</td></tr>`;

    const counts = {};
    filtered.forEach(l => { const b = bookById(l.bookId); if (b) counts[b.title] = (counts[b.title] || 0) + 1; });
    const top = Object.entries(counts).sort((a,b) => b[1]-a[1]).slice(0,5);
    document.getElementById("popularBooks").innerHTML = top.length ? top.map(([title,count]) =>
      `<div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #edf0f5"><span>${escapeHtml(title)}</span><strong>${count}</strong></div>`
    ).join("") : `<p class="empty">No loan activity in this date range.</p>`;
    drawMonthlyChart("reportChart", filtered);
  }

  function drawMonthlyChart(canvasId, data) {
    const canvas = document.getElementById(canvasId);
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(280, rect.width), height = 230;
    canvas.width = width * ratio; canvas.height = height * ratio;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0,0,width,height);

    const months = [];
    for (let i=5; i>=0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth()-i, 1);
      months.push({key:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`, label:d.toLocaleDateString(undefined,{month:"short"})});
    }
    const values = months.map(m => data.filter(l => l.borrowed.slice(0,7) === m.key).length);
    const max = Math.max(1, ...values);
    const left = 30, right = 12, top = 18, bottom = 33;
    const chartH = height - top - bottom, chartW = width - left - right;
    const slot = chartW / months.length, barW = Math.min(34, slot * .52);

    // Static layer: gridlines + axis labels + month labels.
    ctx.font = "11px Arial"; ctx.textAlign = "right"; ctx.fillStyle = "#8b95a7"; ctx.strokeStyle = "#edf0f5";
    for (let i=0; i<=3; i++) {
      const y = top + chartH * i / 3;
      ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(width-right,y); ctx.stroke();
      ctx.fillText(String(Math.round(max * (3-i) / 3)), left-8, y+4);
    }
    months.forEach((m,i) => {
      const x = left + slot*i + (slot-barW)/2;
      ctx.fillStyle="#7c879a"; ctx.textAlign="center"; ctx.fillText(m.label, x+barW/2, height-10);
    });

    // Animated bars: grow from the baseline.
    const drawBars = progress => {
      // Clear only the bar area (below the top gridline) so labels stay put.
      ctx.clearRect(0, top-2, width, chartH+4);
      // Redraw gridlines that were cleared inside the bar area.
      ctx.strokeStyle = "#edf0f5";
      for (let i=0; i<=3; i++) {
        const y = top + chartH * i / 3;
        ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(width-right,y); ctx.stroke();
      }
      const ease = 1 - Math.pow(1 - progress, 3); // easeOutCubic
      months.forEach((m,i) => {
        const h = (values[i] / max * chartH) * ease;
        const x = left + slot*i + (slot-barW)/2;
        ctx.fillStyle = "#4968e8";
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, top+chartH-h, barW, h, 5); else ctx.rect(x, top+chartH-h, barW, h);
        ctx.fill();
      });
    };

    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion || !window.requestAnimationFrame) { drawBars(1); return; }

    if (canvas._chartAnim) cancelAnimationFrame(canvas._chartAnim);
    const duration = 650, startTime = performance.now();
    const step = now => {
      const p = Math.min(1, (now - startTime) / duration);
      drawBars(p);
      if (p < 1) canvas._chartAnim = requestAnimationFrame(step);
      else canvas._chartAnim = null;
    };
    canvas._chartAnim = requestAnimationFrame(step);
  }

  function openModal(id) {
    if (id === "loanModal") populateLoanForm();
    if (id === "holdModal") populateHoldForm();
    if (id === "reviewModal") populateReviewForm();
    if (id === "bookModal" && !editingBookId) resetBookForm();
    if (id === "memberModal" && !editingMemberId) resetMemberForm();
    document.getElementById(id).classList.add("open");
  }
  function closeModal(id) { document.getElementById(id).classList.remove("open"); }
  document.querySelectorAll(".modal-backdrop").forEach(backdrop => backdrop.addEventListener("click", e => {
    if (e.target === backdrop) backdrop.classList.remove("open");
  }));

  document.getElementById("bookForm").addEventListener("submit", async e => {
    e.preventDefault();
    const data = bookFormData();
    const wasEditing = !!editingBookId;
    try {
      if (editingBookId) await apiRequest(`/api/books/${editingBookId}`, data, "PUT");
      else await apiRequest("/api/books", data);
      e.target.reset(); document.getElementById("bookCopies").value = 1;
      resetBookForm(); closeModal("bookModal"); await refreshData();
      showToast(wasEditing ? "Book updated." : "Book added.", "success");
    } catch (error) { window.alert(error.message); }
  });

  document.getElementById("memberForm").addEventListener("submit", async e => {
    e.preventDefault();
    const name = document.getElementById("memberName").value.trim();
    const email = document.getElementById("memberEmail").value.trim();
    if (!name || (!editingMemberId && members.some(member => member.name.toLowerCase() === name.toLowerCase()))) {
      document.getElementById("memberName").setCustomValidity("A member with this name is already registered.");
      document.getElementById("memberName").reportValidity();
      return;
    }
    const wasEditing = !!editingMemberId;
    try {
      if (editingMemberId) await apiRequest(`/api/members/${editingMemberId}`, {name, email}, "PUT");
      else await apiRequest("/api/members", {name, email});
      e.target.reset(); resetMemberForm(); closeModal("memberModal"); await refreshData();
      showToast(wasEditing ? "Member updated." : "Member added.", "success");
    } catch (error) { window.alert(error.message); }
  });
  document.getElementById("memberName").addEventListener("input", e => e.target.setCustomValidity(""));

  function populateLoanForm() {
    const availableBooks = books.filter(b => availableCount(b) > 0);
    document.getElementById("loanBook").innerHTML = availableBooks.map(b =>
      `<option value="${b.id}">${escapeHtml(b.title)} (${availableCount(b)} available)</option>`).join("")
      || `<option value="">No books available</option>`;
    document.getElementById("loanBook").disabled = !availableBooks.length;
    document.getElementById("loanMember").innerHTML = members.map(member => `<option value="${member.id}">${escapeHtml(member.name)}</option>`).join("");
    document.getElementById("loanMember").disabled = !members.length;
  }
  document.getElementById("loanForm").addEventListener("submit", async e => {
    e.preventDefault();
    const bookId = Number(document.getElementById("loanBook").value);
    const book = bookById(bookId);
    if (!book || availableCount(book) <= 0 || !members.length) return;
    try {
      await apiRequest("/api/loans", {
        bookId,
        memberId:Number(document.getElementById("loanMember").value),
        days:Number(document.getElementById("loanDays").value)
      });
      closeModal("loanModal"); await refreshData();
      showToast(`"${book.title}" checked out.`, "success");
    } catch (error) { window.alert(error.message); }
  });

  async function returnBook(id) {
    const loan = loans.find(item => item.id === id);
    if (!loan || loan.returned) return;
    try {
      await apiRequest(`/api/loans/${id}/return`, {});
      await refreshData();
      showToast("Book returned.", "success");
    } catch (error) { window.alert(error.message); }
  }

  function resetDates() {
    document.getElementById("fromDate").value = shiftDay(today,-30);
    document.getElementById("toDate").value = iso(today);
    renderReports();
  }
  function csvCell(value) { return `"${String(value ?? "").replace(/"/g,'""')}"`; }
  function exportCsv() {
    const from = document.getElementById("fromDate").value, to = document.getElementById("toDate").value;
    const filtered = loans.filter(l => (!from || l.borrowed >= from) && (!to || l.borrowed <= to));
    const rows = [["Book","Author","Category","Member","Borrowed","Due date","Returned","Status","Fine","Renewals"]];
    filtered.forEach(l => {
      const b = bookById(l.bookId);
      rows.push([b?.title || "Removed book", b?.author || "", b?.category || "", l.member, l.borrowed, l.due, l.returned, loanStatus(l), Number(l.fine || 0).toFixed(2), l.renewals || 0]);
    });
    const csv = "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], {type:"text/csv;charset=utf-8"});
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `library-report-${iso(today)}.csv`; a.click();
    URL.revokeObjectURL(url);
    showToast("Report exported as CSV.", "success");
  }

  function exportBooksCsv() {
    const rows = [["Title","Author","Category","Copies","Available","Shelf","ISBN","Rating","Ratings"]];
    books.forEach(b => rows.push([b.title, b.author, b.category, b.copies, availableCount(b), b.shelf || "", b.isbn || "", b.rating || 0, b.ratingCount || 0]));
    const csv = "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], {type:"text/csv;charset=utf-8"});
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `library-books-${iso(today)}.csv`; a.click();
    URL.revokeObjectURL(url);
    showToast("Book list exported as CSV.", "success");
  }

  function parseCsvLine(line) {
    const out = [];
    let cur = "", inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false; }
        else cur += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === ",") { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  }

  async function importBooksCsv() {
    const text = document.getElementById("importText").value.trim();
    if (!text) { window.alert("Paste some CSV rows first."); return; }
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (/title/i.test(lines[0]) && /author/i.test(lines[0])) lines.shift();
    let ok = 0;
    const errors = [];
    for (const line of lines) {
      const [title, author, category, copies, shelf, isbn] = parseCsvLine(line);
      if (!title || !author) { errors.push(line); continue; }
      try {
        await apiRequest("/api/books", { title, author, category: category || "Fiction", copies: Number(copies) || 1, shelf: shelf || "", isbn: isbn || "", cover: "", description: "" });
        ok++;
      } catch (error) { errors.push(`${line} → ${error.message}`); }
    }
    closeModal("importModal");
    document.getElementById("importText").value = "";
    await refreshData();
    if (errors.length) window.alert(`Imported ${ok} book(s).\nSkipped ${errors.length}:\n` + errors.slice(0, 5).join("\n"));
    else showToast(`Imported ${ok} book(s).`, "success");
  }

  function populateHoldForm() {
    document.getElementById("holdBook").innerHTML = books.map(b =>
      `<option value="${b.id}">${escapeHtml(b.title)} (${availableCount(b)} available)</option>`).join("");
    document.getElementById("holdMember").innerHTML = members.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("");
  }
  document.getElementById("holdForm").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      await apiRequest("/api/holds", { bookId: Number(document.getElementById("holdBook").value), memberId: Number(document.getElementById("holdMember").value) });
      e.target.reset(); closeModal("holdModal"); await refreshData();
      showToast("Hold placed.", "success");
    } catch (error) { window.alert(error.message); }
  });

  function populateReviewForm() {
    document.getElementById("reviewBook").innerHTML = books.map(b => `<option value="${b.id}">${escapeHtml(b.title)}</option>`).join("");
    document.getElementById("reviewMember").innerHTML = members.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("");
  }
  document.getElementById("reviewForm").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      await apiRequest("/api/reviews", {
        bookId: Number(document.getElementById("reviewBook").value),
        memberId: Number(document.getElementById("reviewMember").value),
        stars: Number(document.getElementById("reviewStars").value),
        comment: document.getElementById("reviewComment").value.trim()
      });
      e.target.reset(); closeModal("reviewModal"); await refreshData();
      showToast("Review added.", "success");
    } catch (error) { window.alert(error.message); }
  });

  function renderAll() { renderDashboard(); renderBooks(); renderMembers(); renderLoans(); renderHolds(); renderReviews(); renderPortal(); renderReports(); }
  document.getElementById("bookSearch").addEventListener("input", renderBooks);
  document.getElementById("bookCategoryFilter").addEventListener("change", renderBooks);
  document.getElementById("bookAvailFilter").addEventListener("change", renderBooks);
  document.getElementById("memberSearch").addEventListener("input", renderMembers);
  document.getElementById("loanStatusFilter").addEventListener("change", renderLoans);
  document.getElementById("portalMember").addEventListener("change", renderPortal);
  document.querySelectorAll("th.sortable").forEach(th => th.addEventListener("click", () => {
    const k = th.dataset.sort;
    if (bookSort.key === k) bookSort.dir *= -1;
    else bookSort = { key: k, dir: 1 };
    renderBooks();
  }));
  document.getElementById("fromDate").value = shiftDay(today,-30);
  document.getElementById("toDate").value = iso(today);
  window.addEventListener("resize", () => {
    drawMonthlyChart("dashboardChart", loans);
    if (document.getElementById("reports").classList.contains("active")) renderReports();
  });
  refreshData().catch(error => {
    console.error(error);
    // Not a blocking alert: the status pill shows "API offline" and the page
    // reconnects by itself as soon as the backend answers /api/health.
    showToast("API offline — waiting for the backend; this page reconnects automatically.", "error");
  });
