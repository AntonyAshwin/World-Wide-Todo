import { api } from '../js/api.js';
import { icons } from '../js/icons.js';

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const TODAY_CACHE_KEY = 'tb_today_cache';
const QUEUE_KEY = 'tb_sync_queue';

function dowRow() {
  return DOW.map(d => `<div class="cal-dow">${d}</div>`).join('');
}

function pctBg(pct) {
  const h = pct <= 40 ? pct * 1.5 : 60 + (pct - 40);
  return `hsl(${h}, 65%, 92%)`;
}

function isoDate(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function render(container) {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth() + 1;
  let monthData = {};
  let selectedDate = todayStr;
  let dayTasks = [];
  let syncedHandler = null;
  let expanded = localStorage.getItem('cal_expanded') === 'true';
  let animating = false;

  container.innerHTML = `
    <div style="padding:12px 16px 0">
      <div id="cal-hdr"></div>
      <div id="cal-body" style="overflow:hidden;position:relative;${expanded ? '' : 'height:0'}">
        <div id="cal-slide">
          <div class="cal-dow-row">${dowRow()}</div>
          <div class="cal-grid" id="cal-grid"></div>
        </div>
      </div>
    </div>
    <div id="cal-panel"></div>
    <div style="height:88px"></div>
  `;

  function getEl(id) { return container.querySelector('#' + id); }

  async function loadMonth() {
    const monthStr = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
    try {
      const data = await api.tasks.calendar(monthStr);
      monthData = data.days;
    } catch (e) {
      monthData = {};
    }
    renderHeader();
    renderGrid();
    loadDay(selectedDate);
  }

  function renderHeader() {
    const label = new Date(viewYear, viewMonth - 1, 1)
      .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const chevronStyle = expanded
      ? 'transform:rotate(180deg);transition:transform 0.2s'
      : 'transition:transform 0.2s';
    getEl('cal-hdr').innerHTML = `
      <div class="cal-header" style="justify-content:center">
        <button id="cal-expand" style="display:flex;align-items:center;gap:5px;background:none;border:none;padding:4px 8px;cursor:pointer;color:inherit">
          <span class="cal-month-label" style="margin:0">${label}</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" style="${chevronStyle}"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
      </div>
    `;
    container.querySelector('#cal-expand').addEventListener('click', toggleExpand);
  }

  function toggleExpand() {
    expanded = !expanded;
    localStorage.setItem('cal_expanded', expanded);
    const body = getEl('cal-body');
    const chevron = container.querySelector('#cal-expand svg');
    if (chevron) chevron.style.transform = expanded ? 'rotate(180deg)' : '';

    if (expanded) {
      body.style.transition = 'height 0.3s ease';
      body.style.height = body.scrollHeight + 'px';
      body.addEventListener('transitionend', () => {
        body.style.transition = '';
        body.style.height = '';
      }, { once: true });
    } else {
      body.style.height = body.scrollHeight + 'px';
      body.offsetHeight; // force reflow before transitioning
      body.style.transition = 'height 0.3s ease';
      body.style.height = '0';
      body.addEventListener('transitionend', () => {
        body.style.transition = '';
      }, { once: true });
    }
  }

  function renderGrid() {
    const firstDow = new Date(viewYear, viewMonth - 1, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    let cells = '';
    for (let i = 0; i < firstDow; i++) cells += `<div class="cal-cell"></div>`;
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = isoDate(viewYear, viewMonth, d);
      const isFuture = dateStr > todayStr;
      const isToday = dateStr === todayStr;
      const isSelected = dateStr === selectedDate;
      const info = monthData[dateStr];
      let style = '', pctHtml = '';
      if (!isFuture && info && info.scheduled > 0) {
        const pct = Math.round((info.completed / info.scheduled) * 100);
        style = `background-color:${pctBg(pct)};`;
        pctHtml = `<span class="cal-pct">${pct}%</span>`;
      }
      const cls = ['cal-cell',
        isFuture ? 'cal-future' : 'cal-past',
        isToday ? 'cal-today' : '',
        isSelected ? 'cal-selected' : '',
      ].filter(Boolean).join(' ');
      cells += `<div class="${cls}" data-date="${dateStr}" style="${style}"><span class="cal-day-num">${d}</span>${pctHtml}</div>`;
    }
    const grid = getEl('cal-grid');
    grid.innerHTML = cells;
    grid.querySelectorAll('.cal-past, .cal-today').forEach(cell => {
      cell.addEventListener('click', () => {
        if (animating) return;
        const date = cell.dataset.date;
        if (!date) return;
        selectedDate = date;
        grid.querySelectorAll('.cal-cell').forEach(c => c.classList.remove('cal-selected'));
        cell.classList.add('cal-selected');
        loadDay(date);
      });
    });
  }

  function initSwipe() {
    let startX = 0, startY = 0, dragging = false;

    function onStart(e) {
      if (animating) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dragging = false;
    }

    function onMove(e) {
      if (animating || !expanded) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!dragging) {
        if (Math.abs(dx) < 8) return;
        if (Math.abs(dy) > Math.abs(dx)) return; // vertical scroll wins
        dragging = true;
      }
      e.preventDefault();
      const slide = getEl('cal-slide');
      if (slide) slide.style.transform = `translateX(${dx}px)`;
    }

    function onEnd(e) {
      if (animating) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      const slide = getEl('cal-slide');

      if (!expanded || !dragging) {
        // Collapsed or purely vertical — simple threshold nav, no animation
        dragging = false;
        if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy)) {
          if (dx < 0) nextMonth(); else prevMonth();
        }
        return;
      }

      dragging = false;

      if (Math.abs(dx) < 50) {
        snapBack(slide);
        return;
      }

      const goNext = dx < 0;
      const nowYear = now.getFullYear(), nowMonth = now.getMonth() + 1;
      if (goNext && viewYear >= nowYear && viewMonth >= nowMonth) {
        snapBack(slide);
        return;
      }

      animateToMonth(goNext, slide);
    }

    container.addEventListener('touchstart', onStart, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd, { passive: true });

    return () => {
      container.removeEventListener('touchstart', onStart);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
    };
  }

  function snapBack(slide) {
    if (!slide) return;
    slide.style.transition = 'transform 0.25s ease';
    slide.style.transform = 'translateX(0)';
    slide.addEventListener('transitionend', () => { slide.style.transition = ''; }, { once: true });
  }

  async function animateToMonth(goNext, oldSlide) {
    animating = true;
    const body = getEl('cal-body');
    const slideWidth = body.offsetWidth;

    let newY = viewYear, newM = viewMonth;
    if (goNext) { newM++; if (newM > 12) { newM = 1; newY++; } }
    else { newM--; if (newM < 1) { newM = 12; newY--; } }

    // Fetch new month data in parallel with animation
    const monthStr = `${newY}-${String(newM).padStart(2, '0')}`;
    const dataPromise = api.tasks.calendar(monthStr).then(d => d.days).catch(() => ({}));

    // New slide positioned offscreen
    const newSlide = document.createElement('div');
    newSlide.style.cssText = `position:absolute;top:0;left:0;width:100%;will-change:transform;transform:translateX(${goNext ? slideWidth : -slideWidth}px)`;
    newSlide.innerHTML = `<div class="cal-dow-row">${dowRow()}</div><div class="cal-grid" id="cal-grid-tmp"></div>`;
    body.appendChild(newSlide);

    // Double rAF ensures layout before transition starts
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

    const target = goNext ? -slideWidth : slideWidth;
    oldSlide.style.transition = 'transform 0.3s ease';
    oldSlide.style.transform = `translateX(${target}px)`;
    newSlide.style.transition = 'transform 0.3s ease';
    newSlide.style.transform = 'translateX(0)';

    const [newMonthData] = await Promise.all([
      dataPromise,
      new Promise(r => setTimeout(r, 320)),
    ]);

    // Update state
    viewYear = newY;
    viewMonth = newM;
    monthData = newMonthData;
    const nowYear = now.getFullYear(), nowMonth = now.getMonth() + 1;
    selectedDate = (newY === nowYear && newM === nowMonth) ? todayStr : isoDate(newY, newM, 1);

    // Rebuild body with proper IDs
    body.innerHTML = `<div id="cal-slide"><div class="cal-dow-row">${dowRow()}</div><div class="cal-grid" id="cal-grid"></div></div>`;

    animating = false;
    renderHeader();
    renderGrid();
    loadDay(selectedDate);
  }

  async function loadDay(dateStr) {
    const panel = getEl('cal-panel');
    if (!panel) return;

    if (dateStr === todayStr) {
      const hasQueue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]').length > 0;
      if (hasQueue) {
        dayTasks = loadTodayFromCache();
        renderPanel(todayStr);
        if (!syncedHandler) {
          syncedHandler = () => { syncedHandler = null; loadDay(todayStr); };
          window.addEventListener('tb:synced', syncedHandler, { once: true });
        }
        return;
      }
    }

    panel.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;padding:20px"><div class="spinner"></div></div>`;
    try {
      const data = await api.tasks.history(dateStr);
      dayTasks = data.tasks;
      if (dateStr === todayStr) saveTodayCache();
    } catch (e) {
      dayTasks = dateStr === todayStr ? loadTodayFromCache() : [];
    }
    renderPanel(dateStr);
  }

  function saveTodayCache() {
    localStorage.setItem(TODAY_CACHE_KEY, JSON.stringify({
      tasks: dayTasks.map(t => ({ ...t, completedToday: t.completedOnDate })),
      date: todayStr,
    }));
  }

  function loadTodayFromCache() {
    try {
      const raw = localStorage.getItem(TODAY_CACHE_KEY);
      if (!raw) return [];
      const { tasks } = JSON.parse(raw);
      return (tasks || []).map(t => ({
        ...t,
        completedOnDate: t.completedToday ?? t.completedOnDate ?? false,
        completedPoints: t.completedPoints ?? 0,
      }));
    } catch (e) {
      return [];
    }
  }

  function syncMonthDataFromDayTasks() {
    if (!monthData[todayStr]) monthData[todayStr] = { scheduled: dayTasks.length, completed: 0 };
    monthData[todayStr] = {
      scheduled: monthData[todayStr].scheduled,
      completed: dayTasks.filter(t => t.completedOnDate).length,
    };
  }

  function renderPanel(dateStr) {
    const panel = getEl('cal-panel');
    if (!panel) return;
    const isToday = dateStr === todayStr;
    const label = new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'long', month: 'short', day: 'numeric',
    });
    if (!dayTasks.length) {
      panel.innerHTML = `
        <div class="section-header"><span style="font-size:14px;font-weight:600">${label}</span></div>
        <div class="empty" style="padding:20px 0">
          <div class="empty-icon">${icons.clipboardList()}</div>
          <div class="empty-text">No tasks this day</div>
        </div>
      `;
      return;
    }
    const sorted = [...dayTasks].sort((a, b) => {
      if (a.completedOnDate !== b.completedOnDate) return a.completedOnDate ? 1 : -1;
      return b.points - a.points;
    });
    panel.innerHTML = `
      <div class="section-header"><span style="font-size:14px;font-weight:600">${label}</span></div>
      ${sorted.map(t => {
        const done = t.completedOnDate ? 'done' : '';
        const style = isToday ? 'cursor:pointer' : 'pointer-events:none;cursor:default';
        return `<div class="task-item ${done}" data-id="${t.id}" style="${style}">
          <div class="task-check">
            <svg class="task-check-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
          </div>
          <div class="task-info"><div class="task-name">${escHtml(t.name)}</div></div>
          <div class="task-points">${t.completedOnDate ? '+' + t.completedPoints : t.points}pts</div>
        </div>`;
      }).join('')}
    `;
    if (isToday) {
      panel.querySelectorAll('.task-item').forEach(el => {
        el.addEventListener('click', () => toggle(el.dataset.id));
      });
    }
  }

  async function toggle(taskId) {
    const task = dayTasks.find(t => t.id === taskId);
    if (!task) return;
    const wasCompleted = task.completedOnDate;

    task.completedOnDate = !wasCompleted;
    task.completedPoints = task.completedOnDate ? task.points : 0;
    syncMonthDataFromDayTasks();
    renderGrid();
    renderPanel(todayStr);
    saveTodayCache();

    try {
      const result = await api.tasks.complete(taskId);
      task.completedOnDate = result.completed;
      task.completedPoints = result.completed ? result.points : 0;
      syncMonthDataFromDayTasks();
      renderGrid();
      renderPanel(todayStr);
      saveTodayCache();
    } catch (e) {
      if (e instanceof TypeError) {
        const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
        q.push({ taskId, timestamp: Date.now() });
        localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
      } else {
        task.completedOnDate = wasCompleted;
        task.completedPoints = wasCompleted ? task.points : 0;
        syncMonthDataFromDayTasks();
        renderGrid();
        renderPanel(todayStr);
        saveTodayCache();
      }
    }
  }

  function setViewMonth(y, m) {
    viewYear = y;
    viewMonth = m;
    monthData = {};
    const nowYear = now.getFullYear(), nowMonth = now.getMonth() + 1;
    selectedDate = (y === nowYear && m === nowMonth) ? todayStr : isoDate(y, m, 1);
    loadMonth();
  }

  function prevMonth() {
    let m = viewMonth - 1, y = viewYear;
    if (m < 1) { m = 12; y--; }
    setViewMonth(y, m);
  }

  function nextMonth() {
    const nowYear = now.getFullYear(), nowMonth = now.getMonth() + 1;
    if (viewYear > nowYear || (viewYear === nowYear && viewMonth >= nowMonth)) return;
    let m = viewMonth + 1, y = viewYear;
    if (m > 12) { m = 1; y++; }
    setViewMonth(y, m);
  }

  loadMonth();
  const cleanupSwipe = initSwipe();

  return () => {
    cleanupSwipe();
    if (syncedHandler) window.removeEventListener('tb:synced', syncedHandler);
  };
}
