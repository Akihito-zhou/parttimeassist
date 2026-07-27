const SLOT_MINUTES = 10;
const SLOT_HEIGHT = 26;
const START_HOUR = 0;
const END_HOUR = 24;
const START_MINUTES = START_HOUR * 60;
const END_MINUTES = END_HOUR * 60;
const TOTAL_SLOTS = (END_MINUTES - START_MINUTES) / SLOT_MINUTES;
const DEFAULT_SCROLL_HOUR = 8;
const DRAG_THRESHOLD = 5;

const state = {
  shifts: [],
  summary: null,
  template: null,
  selectedDate: new Date(),
  currentMonth: new Date(),
  currentView: "month",
  selectedShiftId: null,
  selectedSlot: null,
  clipboard: null,
  history: [],
  drag: null,
  weekScrollInitialized: false,
  suppressClickUntil: 0,
};

const weekdayNames = ["日", "一", "二", "三", "四", "五", "六"];
const weekdayNamesMondayFirst = ["一", "二", "三", "四", "五", "六", "日"];

function mustQuery(selector) {
  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`页面缺少必要节点：${selector}`);
  }
  return element;
}

const elements = {
  workspace: mustQuery(".workspace"),
  metrics: mustQuery("#metrics"),
  calendarViewKicker: mustQuery("#calendar-view-kicker"),
  monthLabel: mustQuery("#month-label"),
  clipboardStatus: mustQuery("#clipboard-status"),
  weekdayRow: mustQuery("#weekday-row"),
  calendarGrid: mustQuery("#calendar-grid"),
  monthView: mustQuery("#month-view"),
  weekView: mustQuery("#week-view"),
  weekHeader: mustQuery("#week-header"),
  weekScrollShell: mustQuery("#week-scroll-shell"),
  timeAxis: mustQuery("#time-axis"),
  weekColumns: mustQuery("#week-columns"),
  agendaTitle: mustQuery("#agenda-title"),
  agendaList: mustQuery("#agenda-list"),
  selectedDatePill: mustQuery("#selected-date-pill"),
  quickCreateButton: mustQuery("#quick-create-button"),
  todayJumpButton: mustQuery("#today-jump-button"),
  prevNavButton: mustQuery("#prev-month-button"),
  nextNavButton: mustQuery("#next-month-button"),
  monthViewButton: mustQuery("#month-view-button"),
  weekViewButton: mustQuery("#week-view-button"),
  clearSelectionButton: mustQuery("#clear-selection-button"),
  inspectorEmpty: mustQuery("#inspector-empty"),
  inspectorForm: mustQuery("#inspector-form"),
  inspectorMeta: mustQuery("#inspector-meta"),
  deleteShiftButton: mustQuery("#delete-shift-button"),
  toastRoot: mustQuery("#toast-root"),
  templateForm: mustQuery("#template-form"),
  inspectorFields: {
    work_name: mustQuery("#edit-work-name"),
    start_dt: mustQuery("#edit-start-dt"),
    end_dt: mustQuery("#edit-end-dt"),
    break_minutes: mustQuery("#edit-break-minutes"),
    weekday_rate: mustQuery("#edit-weekday-rate"),
    weekend_rate: mustQuery("#edit-weekend-rate"),
    is_vacation: mustQuery("#edit-is-vacation"),
  },
  templateFields: {
    work_name: mustQuery("#template-work-name"),
    start_time: mustQuery("#template-start-time"),
    end_time: mustQuery("#template-end-time"),
    break_minutes: mustQuery("#template-break-minutes"),
    weekday_rate: mustQuery("#template-weekday-rate"),
    weekend_rate: mustQuery("#template-weekend-rate"),
    is_vacation: mustQuery("#template-is-vacation"),
  },
};

function pad(value) {
  return String(value).padStart(2, "0");
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function roundToStep(value, step) {
  return Math.round(value / step) * step;
}

function dateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfDay(value) {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function startOfMonth(value) {
  const date = startOfDay(value);
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function startOfWeek(value) {
  const date = startOfDay(value);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date;
}

function addDays(value, amount) {
  const date = new Date(value);
  date.setDate(date.getDate() + amount);
  return date;
}

function addMonths(value, amount) {
  return new Date(value.getFullYear(), value.getMonth() + amount, 1);
}

function parseTimeToMinutes(value) {
  if (typeof value !== "string" || !value.includes(":")) {
    return 9 * 60;
  }
  const [hourText, minuteText] = value.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
    return 9 * 60;
  }
  return clamp(hour * 60 + minute, START_MINUTES, END_MINUTES - SLOT_MINUTES);
}

function minutesSinceDayStart(value) {
  const date = value instanceof Date ? value : new Date(value);
  return date.getHours() * 60 + date.getMinutes();
}

function buildDateTime(dayDate, totalMinutes) {
  const date = startOfDay(dayDate);
  date.setMinutes(totalMinutes);
  return date;
}

function parseDateKey(value) {
  const [year, month, day] = String(value)
    .split("-")
    .map((part) => Number(part));
  return new Date(year, month - 1, day);
}

function toLocalDateTimeString(value) {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function getWeekDates(value) {
  const weekStart = startOfWeek(value);
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
}

function formatMonthLabel(value) {
  return `${value.getFullYear()} 年 ${value.getMonth() + 1} 月`;
}

function formatWeekLabel(weekDates) {
  const first = weekDates[0];
  const last = weekDates[weekDates.length - 1];
  if (first.getFullYear() === last.getFullYear() && first.getMonth() === last.getMonth()) {
    return `${first.getFullYear()} 年 ${first.getMonth() + 1} 月 ${first.getDate()} - ${last.getDate()} 日`;
  }
  if (first.getFullYear() === last.getFullYear()) {
    return `${first.getFullYear()} 年 ${first.getMonth() + 1} 月 ${first.getDate()} 日 - ${
      last.getMonth() + 1
    } 月 ${last.getDate()} 日`;
  }
  return `${first.getFullYear()}/${first.getMonth() + 1}/${first.getDate()} - ${
    last.getFullYear()
  }/${last.getMonth() + 1}/${last.getDate()}`;
}

function formatLongDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 星期${weekdayNames[date.getDay()]}`;
}

function formatDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatShortTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatCurrency(value) {
  return `¥${Math.round(value).toLocaleString("zh-CN")}`;
}

function formatHours(value) {
  return `${Number(value).toFixed(1)}h`;
}

function formatMinutesAsTime(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${pad(hours)}:${pad(minutes)}`;
}

function formatMinutesRange(startMinutes, endMinutes) {
  return `${formatMinutesAsTime(startMinutes)} - ${formatMinutesAsTime(endMinutes)}`;
}

function formatSlotTarget(slot) {
  const date = startOfDay(slot.date);
  return `${date.getMonth() + 1}/${date.getDate()} ${weekdayNames[date.getDay()]} ${formatMinutesAsTime(
    slot.startMinutes
  )}`;
}

function weekdayIndexMondayFirst(value) {
  const date = value instanceof Date ? value : new Date(value);
  return (date.getDay() + 6) % 7;
}

function sumShiftHours(shifts) {
  return shifts.reduce((total, shift) => total + Number(shift.hours || 0), 0);
}

function sumShiftEarnings(shifts) {
  return shifts.reduce((total, shift) => total + Number(shift.earnings || 0), 0);
}

function getWeekShifts(targetDate) {
  const weekStart = startOfWeek(targetDate);
  const weekEnd = addDays(weekStart, 7);
  return sortShifts(
    state.shifts.filter((shift) => {
      const shiftDate = startOfDay(shift.start_dt);
      return shiftDate >= weekStart && shiftDate < weekEnd;
    })
  );
}

function getWeekHours(targetDate) {
  return sumShiftHours(getWeekShifts(targetDate));
}

function getMonthHours(targetDate) {
  const monthStart = startOfMonth(targetDate);
  const nextMonth = addMonths(monthStart, 1);
  return sumShiftHours(
    state.shifts.filter((shift) => {
      const shiftDate = startOfDay(shift.start_dt);
      return shiftDate >= monthStart && shiftDate < nextMonth;
    })
  );
}

function getMonthEarnings(targetDate) {
  const monthStart = startOfMonth(targetDate);
  const nextMonth = addMonths(monthStart, 1);
  return sumShiftEarnings(
    state.shifts.filter((shift) => {
      const shiftDate = startOfDay(shift.start_dt);
      return shiftDate >= monthStart && shiftDate < nextMonth;
    })
  );
}

function formatWeekRange(value) {
  const weekStart = startOfWeek(value);
  const weekEnd = addDays(weekStart, 6);
  return `${weekStart.getMonth() + 1}/${weekStart.getDate()} - ${weekEnd.getMonth() + 1}/${weekEnd.getDate()}`;
}

function formatMonthRange(value) {
  const monthStart = startOfMonth(value);
  return `${monthStart.getFullYear()}年${monthStart.getMonth() + 1}月`;
}

function diffDays(left, right) {
  const leftDate = startOfDay(left);
  const rightDate = startOfDay(right);
  return Math.round((leftDate - rightDate) / (24 * 60 * 60 * 1000));
}

function isTextEntryTarget(target) {
  return Boolean(
    target instanceof HTMLElement && (target.closest("input, textarea, select") || target.isContentEditable)
  );
}

function shiftToPayload(shift) {
  return {
    work_name: shift.work_name,
    start_dt: shift.start_dt,
    end_dt: shift.end_dt,
    break_minutes: shift.break_minutes,
    hourly_rate: shift.hourly_rate,
    weekday_rate: shift.weekday_rate,
    weekend_rate: shift.weekend_rate,
    is_vacation: shift.is_vacation,
  };
}

function matchesShiftPayload(shift, payload) {
  return (
    shift.work_name === payload.work_name &&
    shift.start_dt === payload.start_dt &&
    shift.end_dt === payload.end_dt &&
    Number(shift.break_minutes) === Number(payload.break_minutes) &&
    Number(shift.hourly_rate) === Number(payload.hourly_rate) &&
    Number(shift.weekday_rate) === Number(payload.weekday_rate) &&
    Number(shift.weekend_rate) === Number(payload.weekend_rate) &&
    Boolean(shift.is_vacation) === Boolean(payload.is_vacation)
  );
}

function findShiftByReference(reference) {
  if (!reference) {
    return null;
  }
  if (reference.shiftId) {
    const byId = state.shifts.find((shift) => shift.id === reference.shiftId);
    if (byId) {
      return byId;
    }
  }
  if (reference.payload) {
    return state.shifts.find((shift) => matchesShiftPayload(shift, reference.payload)) || null;
  }
  return null;
}

function pushHistory(entry) {
  state.history.push(entry);
  if (state.history.length > 50) {
    state.history.shift();
  }
}

function sameDay(left, right) {
  return dateKey(left) === dateKey(right);
}

function sortShifts(shifts) {
  return [...shifts].sort((a, b) => new Date(a.start_dt) - new Date(b.start_dt));
}

function buildDayLayoutMap(shifts) {
  const items = sortShifts(shifts).map((shift) => ({
    shift,
    startMinutes: minutesSinceDayStart(shift.start_dt),
    endMinutes: minutesSinceDayStart(shift.end_dt),
    column: 0,
    columns: 1,
  }));

  if (!items.length) {
    return new Map();
  }

  let active = [];
  let groupItems = [];
  let columnEnds = [];

  function finalizeGroup() {
    const columns = Math.max(1, ...groupItems.map((item) => item.column + 1));
    groupItems.forEach((item) => {
      item.columns = columns;
    });
    active = [];
    groupItems = [];
    columnEnds = [];
  }

  items.forEach((item) => {
    active = active.filter((activeItem) => activeItem.endMinutes > item.startMinutes);
    if (!active.length && groupItems.length) {
      finalizeGroup();
    }

    let column = columnEnds.findIndex((endMinutes) => endMinutes <= item.startMinutes);
    if (column === -1) {
      column = columnEnds.length;
    }

    columnEnds[column] = item.endMinutes;
    item.column = column;
    active.push(item);
    groupItems.push(item);
  });

  if (groupItems.length) {
    finalizeGroup();
  }

  return new Map(
    items.map((item) => [
      item.shift.id,
      {
        column: item.column,
        columns: item.columns,
      },
    ])
  );
}

function getSelectedShift() {
  return state.shifts.find((shift) => shift.id === state.selectedShiftId) || null;
}

function getShiftsForDate(targetDate) {
  return sortShifts(
    state.shifts.filter((shift) => sameDay(new Date(shift.start_dt), targetDate))
  );
}

function getTemplateDurationMinutes() {
  syncTemplateFromForm();
  const startMinutes = parseTimeToMinutes(state.template.start_time);
  const endMinutes = parseTimeToMinutes(state.template.end_time);
  const rawDuration = endMinutes - startMinutes;
  if (rawDuration <= 0) {
    return 4 * 60;
  }
  return clamp(roundToStep(rawDuration, SLOT_MINUTES), SLOT_MINUTES, END_MINUTES - START_MINUTES);
}

function showToast(message, kind = "info") {
  const toast = document.createElement("div");
  toast.className = `toast ${kind}`;
  toast.textContent = message;
  elements.toastRoot.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("visible"));
  setTimeout(() => {
    toast.classList.remove("visible");
    setTimeout(() => toast.remove(), 180);
  }, 2600);
}

async function requestJSON(url, options = {}) {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || "请求失败。");
  }
  return payload;
}

function syncTemplateFromForm() {
  state.template = {
    work_name: elements.templateFields.work_name.value.trim(),
    start_time: elements.templateFields.start_time.value,
    end_time: elements.templateFields.end_time.value,
    break_minutes: Number(elements.templateFields.break_minutes.value || 0),
    weekday_rate: Number(elements.templateFields.weekday_rate.value || 0),
    weekend_rate: Number(elements.templateFields.weekend_rate.value || 0),
    is_vacation: elements.templateFields.is_vacation.checked,
  };
}

function fillTemplateForm(template) {
  elements.templateFields.work_name.value = template.work_name;
  elements.templateFields.start_time.value = template.start_time;
  elements.templateFields.end_time.value = template.end_time;
  elements.templateFields.break_minutes.value = template.break_minutes;
  elements.templateFields.weekday_rate.value = template.weekday_rate ?? template.hourly_rate ?? 0;
  elements.templateFields.weekend_rate.value = template.weekend_rate ?? template.hourly_rate ?? 0;
  elements.templateFields.is_vacation.checked = template.is_vacation;
  syncTemplateFromForm();
}

function fillInspector(shift) {
  if (!shift) {
    elements.inspectorEmpty.hidden = false;
    elements.inspectorForm.hidden = true;
    elements.inspectorMeta.textContent = "";
    return;
  }

  elements.inspectorEmpty.hidden = true;
  elements.inspectorForm.hidden = false;
  elements.inspectorFields.work_name.value = shift.work_name;
  elements.inspectorFields.start_dt.value = shift.start_dt;
  elements.inspectorFields.end_dt.value = shift.end_dt;
  elements.inspectorFields.break_minutes.value = shift.break_minutes;
  elements.inspectorFields.weekday_rate.value = shift.weekday_rate ?? shift.hourly_rate;
  elements.inspectorFields.weekend_rate.value = shift.weekend_rate ?? shift.hourly_rate;
  elements.inspectorFields.is_vacation.checked = shift.is_vacation;
  elements.inspectorMeta.textContent = `${formatHours(shift.hours)} · ${formatCurrency(
    shift.earnings
  )} · 适用时薪 ${formatCurrency(shift.hourly_rate)}`;
}

function createPayloadForDate(targetDate, options = {}) {
  syncTemplateFromForm();
  const durationMinutes = options.durationMinutes || getTemplateDurationMinutes();
  const startMinutes =
    options.startMinutes !== undefined
      ? options.startMinutes
      : parseTimeToMinutes(state.template.start_time);
  const clampedStart = clamp(startMinutes, START_MINUTES, END_MINUTES - SLOT_MINUTES);
  const clampedDuration = clamp(durationMinutes, SLOT_MINUTES, END_MINUTES - clampedStart);
  const endMinutes = clamp(clampedStart + clampedDuration, clampedStart + SLOT_MINUTES, END_MINUTES);
  const startDt = buildDateTime(targetDate, clampedStart);
  const endDt = buildDateTime(targetDate, endMinutes);

  return {
    work_name: state.template.work_name,
    start_dt: toLocalDateTimeString(startDt),
    end_dt: toLocalDateTimeString(endDt),
    break_minutes: state.template.break_minutes,
    weekday_rate: state.template.weekday_rate,
    weekend_rate: state.template.weekend_rate,
    is_vacation: state.template.is_vacation,
  };
}

function createPayloadForRange(targetDate, startMinutes, endMinutes) {
  syncTemplateFromForm();
  const clampedStart = clamp(startMinutes, START_MINUTES, END_MINUTES - SLOT_MINUTES);
  const clampedEnd = clamp(endMinutes, clampedStart + SLOT_MINUTES, END_MINUTES);
  const startDt = buildDateTime(targetDate, clampedStart);
  const endDt = buildDateTime(targetDate, clampedEnd);

  return {
    work_name: state.template.work_name,
    start_dt: toLocalDateTimeString(startDt),
    end_dt: toLocalDateTimeString(endDt),
    break_minutes: state.template.break_minutes,
    weekday_rate: state.template.weekday_rate,
    weekend_rate: state.template.weekend_rate,
    is_vacation: state.template.is_vacation,
  };
}

async function refreshData({ keepTemplate = true } = {}) {
  const data = await requestJSON("/api/bootstrap");
  state.shifts = data.shifts;
  state.summary = data.summary;

  if (!keepTemplate || !state.template) {
    fillTemplateForm(data.template);
  }

  if (!state.selectedDate) {
    state.selectedDate = startOfDay(`${data.today}T00:00`);
  }
  if (!state.currentMonth) {
    state.currentMonth = startOfMonth(state.selectedDate);
  }
  if (state.selectedShiftId && !state.shifts.some((shift) => shift.id === state.selectedShiftId)) {
    state.selectedShiftId = null;
  }

  render();
}

function renderClipboardState() {
  const selectedShift = getSelectedShift();
  const copiedShift = state.clipboard && state.clipboard.type === "shift" ? state.clipboard : null;
  const canPaste = Boolean(copiedShift && (state.selectedSlot || state.currentView === "month"));
  const hasUndo = state.history.length > 0;

  if (!copiedShift) {
    elements.clipboardStatus.textContent =
        state.currentView === "week"
        ? selectedShift
          ? `已选中 ${selectedShift.work_name} · Ctrl+C 复制${hasUndo ? " · Ctrl+Z 撤回" : ""} · Del 删除`
          : `Ctrl+C 复制${hasUndo ? " · Ctrl+Z 撤回" : ""} · Del 删除`
        : selectedShift
          ? `已选中 ${selectedShift.work_name} · Ctrl+C 复制`
          : "Ctrl+C 复制选中排班";
    return;
  }

  const copiedRange = formatMinutesRange(
    copiedShift.originalStartMinutes,
    copiedShift.originalStartMinutes + copiedShift.durationMinutes
  );
  if (canPaste) {
    if (state.selectedSlot) {
      elements.clipboardStatus.textContent = `已复制 ${copiedShift.work_name} ${copiedRange} · 目标 ${formatSlotTarget(
        state.selectedSlot
      )} · Ctrl+V 粘贴`;
    } else {
      elements.clipboardStatus.textContent = `已复制 ${copiedShift.work_name} ${copiedRange} · Ctrl+V 粘贴到所选日期`;
    }
    return;
  }

  elements.clipboardStatus.textContent = `已复制 ${copiedShift.work_name} ${copiedRange} · 点空白时间后 Ctrl+V`;
}

function renderMetrics() {
  if (!state.summary) {
    elements.metrics.innerHTML = "";
    return;
  }

  const weekHours = getWeekHours(state.selectedDate);
  const monthHours = getMonthHours(state.currentMonth);
  const monthEarnings = getMonthEarnings(state.currentMonth);
  const earned = state.summary.total_earned;
  const { limits, remaining } = state.summary;
  const thresholdStatus = (key) =>
    remaining[key] >= 0
      ? `还差 ${formatCurrency(remaining[key])}`
      : `已超 ${formatCurrency(Math.abs(remaining[key]))}`;

  const items = [
    {
      label: "年度总收入",
      value: formatCurrency(earned),
      note: `${state.summary.rules_year} 年累计`,
    },
    {
      label: `住民税所得割参考线 ${formatCurrency(limits.resident_tax)}`,
      value: thresholdStatus("resident_tax"),
      note: "工资收入且无其他所得；均等割依城市",
    },
    {
      label: `所得税参考线 ${formatCurrency(limits.income_tax)}`,
      value: thresholdStatus("income_tax"),
      note: "工资收入且无其他所得",
    },
    {
      label: `勤劳学生扣除资格线 ${formatCurrency(limits.working_student)}`,
      value: thresholdStatus("working_student"),
      note: "工资收入；还需符合学校等资格",
    },
    {
      label: `社保扶养一般线 ${formatCurrency(limits.social_insurance_dependent)}`,
      value: thresholdStatus("social_insurance_dependent"),
      note: `仅被扶养者；19–22岁亲属通常为 ${formatCurrency(limits.young_dependent)}`,
    },
    {
      label: "住民税线日均余量",
      value: formatCurrency(state.summary.daily_target_resident_tax),
      note: "从今天到年底",
    },
    {
      label: "当前周工时",
      value: formatHours(weekHours),
      note: formatWeekRange(state.selectedDate),
    },
    {
      label: "当前月工时",
      value: formatHours(monthHours),
      note: formatMonthRange(state.currentMonth),
    },
    {
      label: "当前月工资",
      value: formatCurrency(monthEarnings),
      note: formatMonthRange(state.currentMonth),
    },
    {
      label: "排班总数",
      value: `${state.summary.shift_count} 条`,
      note: "全部记录",
    },
  ];

  elements.metrics.innerHTML = items
    .map(
      ({ label, value, note }) => `
        <article class="metric-card">
          <p>${label}</p>
          <strong>${value}</strong>
          <span class="metric-note">${note}</span>
        </article>
      `
    )
    .join("");
}

function renderViewChrome() {
  const isMonth = state.currentView === "month";
  const weekDates = getWeekDates(state.selectedDate);

  elements.workspace.classList.toggle("is-week-view", !isMonth);
  elements.calendarViewKicker.textContent = isMonth ? "Month View" : "Week View";
  elements.monthLabel.textContent = isMonth ? formatMonthLabel(state.currentMonth) : formatWeekLabel(weekDates);
  elements.prevNavButton.textContent = isMonth ? "上个月" : "上一周";
  elements.nextNavButton.textContent = isMonth ? "下个月" : "下一周";
  elements.monthView.hidden = !isMonth;
  elements.weekView.hidden = isMonth;
  elements.monthViewButton.classList.toggle("is-active", isMonth);
  elements.weekViewButton.classList.toggle("is-active", !isMonth);
  elements.selectedDatePill.textContent = formatLongDate(state.selectedDate);
}

function renderWeekdayRow() {
  elements.weekdayRow.innerHTML = weekdayNamesMondayFirst
    .map((name) => `<div class="weekday">${name}</div>`)
    .join("");
}

function renderMonthView() {
  renderWeekdayRow();
  const firstOfMonth = startOfMonth(state.currentMonth);
  const gridStart = addDays(firstOfMonth, -weekdayIndexMondayFirst(firstOfMonth));
  elements.calendarGrid.innerHTML = "";

  for (let index = 0; index < 42; index += 1) {
    const cellDate = addDays(gridStart, index);
    const cellShifts = getShiftsForDate(cellDate);
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "day-cell";

    if (cellDate.getMonth() !== state.currentMonth.getMonth()) {
      cell.classList.add("other-month");
    }
    if (sameDay(cellDate, new Date())) {
      cell.classList.add("today");
    }
    if (sameDay(cellDate, state.selectedDate)) {
      cell.classList.add("selected");
    }

    const visibleShifts = cellShifts.slice(0, 3);
    const moreCount = Math.max(0, cellShifts.length - visibleShifts.length);

    cell.innerHTML = `
      <div class="day-cell-head">
        <span class="day-number">${cellDate.getDate()}</span>
        <span class="day-hint">双击新建</span>
      </div>
      <div class="day-events">
        ${visibleShifts
          .map(
            (shift) => `
              <span
                class="event-pill ${shift.is_vacation ? "vacation" : "normal"}"
                data-shift-id="${shift.id}"
              >
                ${formatShortTime(shift.start_dt)} ${shift.work_name}
              </span>
            `
          )
          .join("")}
        ${moreCount ? `<span class="more-pill">+${moreCount}</span>` : ""}
      </div>
    `;

    cell.addEventListener("click", () => {
      state.selectedDate = startOfDay(cellDate);
      state.currentMonth = startOfMonth(cellDate);
      state.selectedShiftId = null;
      state.selectedSlot = null;
      render();
    });

    cell.addEventListener("dblclick", async () => {
      state.selectedDate = startOfDay(cellDate);
      state.currentMonth = startOfMonth(cellDate);
      state.selectedSlot = null;
      render();
      await createShiftFromTemplate(cellDate);
    });

    cell.querySelectorAll("[data-shift-id]").forEach((pill) => {
      pill.addEventListener("click", (event) => {
        event.stopPropagation();
        state.selectedDate = startOfDay(cellDate);
        state.currentMonth = startOfMonth(cellDate);
        state.selectedShiftId = Number(pill.dataset.shiftId);
        state.selectedSlot = null;
        render();
      });
    });

    elements.calendarGrid.appendChild(cell);
  }
}

function buildWeekEvent(shift, dayDate, dayIndex, layout = { column: 0, columns: 1 }) {
  const start = new Date(shift.start_dt);
  const end = new Date(shift.end_dt);
  const startMinutes = minutesSinceDayStart(start);
  const endMinutes = minutesSinceDayStart(end);
  const top = ((startMinutes - START_MINUTES) / SLOT_MINUTES) * SLOT_HEIGHT;
  const height = Math.max(((endMinutes - startMinutes) / SLOT_MINUTES) * SLOT_HEIGHT, SLOT_HEIGHT);
  const columnCount = Math.max(layout.columns || 1, 1);
  const columnIndex = clamp(layout.column || 0, 0, columnCount - 1);
  const widthPercent = 100 / columnCount;
  const leftPercent = widthPercent * columnIndex;

  const event = document.createElement("button");
  event.type = "button";
  event.className = `week-event ${shift.is_vacation ? "vacation" : "normal"}`;
  event.dataset.shiftId = shift.id;
  event.style.top = `${top}px`;
  event.style.height = `${height}px`;
  event.style.left = `calc(${leftPercent}% + 4px)`;
  event.style.width = `calc(${widthPercent}% - 8px)`;
  if (state.selectedShiftId === shift.id) {
    event.classList.add("selected");
  }
  event.innerHTML = `
    <span class="week-event-resize is-top" aria-hidden="true"></span>
    <span class="week-event-time">${formatShortTime(start)} - ${formatShortTime(end)}</span>
    <strong>${shift.work_name}</strong>
    <span class="week-event-meta">${formatHours(shift.hours)} · ${formatCurrency(shift.earnings)}</span>
    <span class="week-event-resize is-bottom" aria-hidden="true"></span>
  `;

  event.addEventListener("click", (pointerEvent) => {
    pointerEvent.stopPropagation();
    if (Date.now() < state.suppressClickUntil) {
      return;
    }
    if (state.drag && state.drag.moved) {
      return;
    }
    state.selectedDate = startOfDay(dayDate);
    state.selectedShiftId = shift.id;
    state.selectedSlot = null;
    render();
  });

  event.addEventListener("pointerdown", (pointerEvent) => {
    beginWeekEventInteraction(pointerEvent, shift, dayIndex, event);
  });

  return event;
}

function buildWeekSlotCursor(dayDate) {
  if (!state.selectedSlot || !sameDay(dayDate, state.selectedSlot.date)) {
    return null;
  }

  const previewDuration =
    state.clipboard && state.clipboard.type === "shift" ? state.clipboard.durationMinutes : SLOT_MINUTES;
  const previewEndMinutes = Math.min(state.selectedSlot.startMinutes + previewDuration, END_MINUTES);
  const top = ((state.selectedSlot.startMinutes - START_MINUTES) / SLOT_MINUTES) * SLOT_HEIGHT;
  const height = Math.max(((previewEndMinutes - state.selectedSlot.startMinutes) / SLOT_MINUTES) * SLOT_HEIGHT, SLOT_HEIGHT);
  const cursor = document.createElement("div");

  cursor.className = `week-slot-cursor${
    state.clipboard && state.clipboard.type === "shift" ? " with-preview" : ""
  }`;
  cursor.style.top = `${top}px`;
  cursor.style.height = `${height}px`;
  cursor.innerHTML = `
    <span>${
      state.clipboard && state.clipboard.type === "shift"
        ? `粘贴 ${formatMinutesRange(state.selectedSlot.startMinutes, previewEndMinutes)}`
        : `已选 ${formatMinutesAsTime(state.selectedSlot.startMinutes)}`
    }</span>
  `;
  return cursor;
}

function renderWeekView() {
  const weekDates = getWeekDates(state.selectedDate);
  const totalHeight = TOTAL_SLOTS * SLOT_HEIGHT;

  elements.weekHeader.innerHTML = `
    <div class="week-header-spacer"></div>
    ${weekDates
      .map((date) => {
        const isToday = sameDay(date, new Date());
        const isSelected = sameDay(date, state.selectedDate);
        return `
          <button
            class="week-day-button${isToday ? " today" : ""}${isSelected ? " selected" : ""}"
            type="button"
            data-week-date="${dateKey(date)}"
          >
            <span>${weekdayNames[date.getDay()]}</span>
            <strong>${date.getMonth() + 1}/${date.getDate()}</strong>
          </button>
        `;
      })
      .join("")}
  `;

  elements.timeAxis.innerHTML = `
    <div class="time-axis-inner" style="height:${totalHeight}px">
      ${Array.from({ length: END_HOUR - START_HOUR }, (_, index) => {
        const hour = START_HOUR + index;
        const slotsPerHour = 60 / SLOT_MINUTES;
        return `
          <div class="time-label" style="top:${index * SLOT_HEIGHT * slotsPerHour}px">
            ${pad(hour)}:00
          </div>
        `;
      }).join("")}
    </div>
  `;

  elements.weekColumns.innerHTML = "";
  elements.weekColumns.style.height = `${totalHeight}px`;

  weekDates.forEach((dayDate, dayIndex) => {
    const dayShifts = getShiftsForDate(dayDate);
    const layoutMap = buildDayLayoutMap(dayShifts);
    const dayColumn = document.createElement("div");
    dayColumn.className = "week-day-column";
    if (sameDay(dayDate, new Date())) {
      dayColumn.classList.add("today");
    }
    if (sameDay(dayDate, state.selectedDate)) {
      dayColumn.classList.add("selected");
    }

    const track = document.createElement("div");
    track.className = "week-day-track";
    track.style.height = `${totalHeight}px`;

    const slotLayer = document.createElement("div");
    slotLayer.className = "week-slot-layer";
    const slotsPerHour = 60 / SLOT_MINUTES;
    slotLayer.innerHTML = Array.from({ length: TOTAL_SLOTS }, (_, slotIndex) => {
      const isHourStart = slotIndex % slotsPerHour === 0;
      return `<div class="week-slot${isHourStart ? " hour-start" : ""}"></div>`;
    }).join("");

    const eventLayer = document.createElement("div");
    eventLayer.className = "week-event-layer";

    dayShifts.forEach((shift) => {
      eventLayer.appendChild(buildWeekEvent(shift, dayDate, dayIndex, layoutMap.get(shift.id)));
    });

    track.append(slotLayer, eventLayer);
    const slotCursor = buildWeekSlotCursor(dayDate);
    if (slotCursor) {
      track.appendChild(slotCursor);
    }
    track.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".week-event")) {
        return;
      }
      beginWeekGridSelection(event, dayDate, dayIndex, track, eventLayer);
    });

    track.addEventListener("click", (event) => {
      if (Date.now() < state.suppressClickUntil) {
        return;
      }
      state.selectedDate = startOfDay(dayDate);
      state.selectedShiftId = null;
      state.selectedSlot = {
        date: startOfDay(dayDate),
        startMinutes: getSnappedMinutesFromPointer(event.clientY, track.getBoundingClientRect()),
      };
      render();
    });

    track.addEventListener("dblclick", async (event) => {
      if (event.target.closest(".week-event")) {
        return;
      }
      state.selectedDate = startOfDay(dayDate);
      state.selectedSlot = null;
      const startMinutes = getSnappedMinutesFromPointer(event.clientY, track.getBoundingClientRect());
      render();
      await createShiftFromTemplate(dayDate, {
        startMinutes,
        durationMinutes: getTemplateDurationMinutes(),
      });
    });

    dayColumn.appendChild(track);
    elements.weekColumns.appendChild(dayColumn);
  });

  elements.weekHeader.querySelectorAll("[data-week-date]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedDate = startOfDay(parseDateKey(button.dataset.weekDate));
      state.selectedShiftId = null;
      state.selectedSlot = null;
      render();
    });
  });

  if (!state.weekScrollInitialized) {
    elements.weekScrollShell.scrollTop = DEFAULT_SCROLL_HOUR * 2 * SLOT_HEIGHT - SLOT_HEIGHT;
    state.weekScrollInitialized = true;
  }
}

function renderAgenda() {
  elements.agendaTitle.textContent = formatLongDate(state.selectedDate);
  const shifts = getShiftsForDate(state.selectedDate);

  if (!shifts.length) {
    elements.agendaList.innerHTML = `
      <div class="empty-state compact">
        这一天还没有排班。你可以双击左侧日期，或切到周视图后双击具体时间段。
      </div>
    `;
    return;
  }

  elements.agendaList.innerHTML = shifts
    .map(
      (shift) => `
        <button class="agenda-item" type="button" data-agenda-id="${shift.id}">
          <div>
            <strong>${shift.work_name}</strong>
            <p>${formatDateTime(shift.start_dt)} - ${formatShortTime(shift.end_dt)}</p>
          </div>
          <div class="agenda-meta">
            <span>${formatHours(shift.hours)}</span>
            <span>${formatCurrency(shift.earnings)}</span>
          </div>
        </button>
      `
    )
    .join("");

  elements.agendaList.querySelectorAll("[data-agenda-id]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedShiftId = Number(button.dataset.agendaId);
      state.selectedSlot = null;
      renderInspector();
      if (state.currentView === "week") {
        renderWeekView();
      }
    });
  });
}

function renderInspector() {
  fillInspector(getSelectedShift());
}

function renderCalendar() {
  renderViewChrome();
  if (state.currentView === "month") {
    renderMonthView();
  } else {
    renderWeekView();
  }
}

function render() {
  renderClipboardState();
  renderMetrics();
  renderCalendar();
  renderAgenda();
  renderInspector();
}

async function createShiftFromTemplate(targetDate, options = {}) {
  try {
    const payload = createPayloadForDate(targetDate, options);
    await createShift(payload);
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function createShiftFromRange(targetDate, startMinutes, endMinutes) {
  try {
    const payload = createPayloadForRange(targetDate, startMinutes, endMinutes);
    await createShift(payload);
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function createShift(payload, options = {}) {
  const { successMessage, recordHistory = true } = options;
  const result = await requestJSON("/api/shifts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (recordHistory) {
    pushHistory({
      type: "create",
      reference: {
        shiftId: result.shift.id,
        payload: shiftToPayload(result.shift),
      },
    });
  }
  state.selectedDate = startOfDay(new Date(result.shift.start_dt));
  state.currentMonth = startOfMonth(state.selectedDate);
  state.selectedShiftId = result.shift.id;
  state.selectedSlot = null;
  showToast(successMessage || result.message, "success");
  await refreshData();
  return result.shift;
}

function copySelectedShift() {
  const shift = getSelectedShift();
  if (!shift) {
    showToast("先选中一条排班，再复制。", "info");
    return;
  }

  const start = new Date(shift.start_dt);
  const end = new Date(shift.end_dt);
  state.clipboard = {
    type: "shift",
    shiftId: shift.id,
    work_name: shift.work_name,
    durationMinutes: minutesSinceDayStart(end) - minutesSinceDayStart(start),
    originalStartMinutes: minutesSinceDayStart(start),
    break_minutes: shift.break_minutes,
    weekday_rate: shift.weekday_rate,
    weekend_rate: shift.weekend_rate,
    is_vacation: shift.is_vacation,
  };

  renderClipboardState();
  showToast(`已复制排班：${shift.work_name}`, "success");
}

async function pasteClipboardToSelectedSlot() {
  if (!state.clipboard || state.clipboard.type !== "shift") {
    showToast("剪贴板里没有可粘贴的排班。", "info");
    return;
  }

  let targetDate;
  let startMinutes;

  if (state.selectedSlot) {
    targetDate = state.selectedSlot.date;
    startMinutes = state.selectedSlot.startMinutes;
  } else if (state.currentView === "month") {
    targetDate = state.selectedDate;
    startMinutes = state.clipboard.originalStartMinutes;
  } else {
    showToast("先点一个要粘贴的时间位置。", "info");
    return;
  }

  const endMinutes = startMinutes + state.clipboard.durationMinutes;
  if (endMinutes > END_MINUTES) {
    showToast("这个落点会让排班跨天，当前版本还不支持。", "error");
    return;
  }

  const payload = createPayloadForRange(targetDate, startMinutes, endMinutes);
  payload.work_name = state.clipboard.work_name;
  payload.break_minutes = state.clipboard.break_minutes;
  payload.weekday_rate = state.clipboard.weekday_rate;
  payload.weekend_rate = state.clipboard.weekend_rate;
  payload.is_vacation = state.clipboard.is_vacation;

  try {
    await createShift(payload, { successMessage: "排班已粘贴到选中位置。" });
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function updateShift(shiftId, payload, options = {}) {
  const {
    successMessage = "排班已更新。",
    recordHistory = true,
    previousShift = state.shifts.find((shift) => shift.id === shiftId) || null,
  } = options;
  const result = await requestJSON(`/api/shifts/${shiftId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  if (recordHistory && previousShift) {
    pushHistory({
      type: "update",
      shiftId: result.shift.id,
      before: shiftToPayload(previousShift),
      after: shiftToPayload(result.shift),
    });
  }
  state.selectedShiftId = result.shift.id;
  state.selectedDate = startOfDay(new Date(result.shift.start_dt));
  state.currentMonth = startOfMonth(state.selectedDate);
  state.selectedSlot = null;
  showToast(successMessage, "success");
  await refreshData();
  return result.shift;
}

async function handleInspectorSave(event) {
  event.preventDefault();
  const shift = getSelectedShift();
  if (!shift) {
    return;
  }

  const payload = {
    work_name: elements.inspectorFields.work_name.value.trim(),
    start_dt: elements.inspectorFields.start_dt.value,
    end_dt: elements.inspectorFields.end_dt.value,
    break_minutes: Number(elements.inspectorFields.break_minutes.value || 0),
    weekday_rate: Number(elements.inspectorFields.weekday_rate.value || 0),
    weekend_rate: Number(elements.inspectorFields.weekend_rate.value || 0),
    is_vacation: elements.inspectorFields.is_vacation.checked,
  };

  try {
    await updateShift(shift.id, payload);
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function deleteShiftById(shiftId, options = {}) {
  const {
    successMessage = "排班已删除。",
    requireConfirm = false,
    recordHistory = true,
    shiftSnapshot = state.shifts.find((shift) => shift.id === shiftId) || null,
  } = options;
  if (!shiftSnapshot) {
    return false;
  }
  if (requireConfirm && !window.confirm(`删除“${shiftSnapshot.work_name}”这条排班？`)) {
    return false;
  }
  try {
    const result = await requestJSON(`/api/shifts/${shiftId}`, {
      method: "DELETE",
    });
    if (recordHistory) {
      pushHistory({
        type: "delete",
        payload: shiftToPayload(shiftSnapshot),
      });
    }
    state.selectedShiftId = null;
    state.selectedSlot = null;
    showToast(successMessage || result.message, "success");
    await refreshData();
    return true;
  } catch (error) {
    showToast(error.message, "error");
    return false;
  }
}

async function handleDeleteSelectedShift() {
  const shift = getSelectedShift();
  if (!shift) {
    return;
  }
  await deleteShiftById(shift.id, {
    requireConfirm: true,
    shiftSnapshot: shift,
    successMessage: "排班已删除。",
  });
}

async function undoLastAction() {
  const lastAction = state.history.pop();
  if (!lastAction) {
    showToast("没有可撤回的操作。", "info");
    return;
  }

  try {
    if (lastAction.type === "create") {
      const createdShift = findShiftByReference(lastAction.reference);
      if (!createdShift) {
        showToast("刚才创建的排班已经不存在了。", "info");
        state.history.push(lastAction);
        return;
      }
      const deleted = await deleteShiftById(createdShift.id, {
        recordHistory: false,
        shiftSnapshot: createdShift,
        successMessage: "已撤回创建。",
      });
      if (!deleted) {
        state.history.push(lastAction);
      }
      return;
    }

    if (lastAction.type === "delete") {
      await createShift(lastAction.payload, {
        recordHistory: false,
        successMessage: "已撤回删除。",
      });
      return;
    }

    if (lastAction.type === "update") {
      const targetShift =
        state.shifts.find((shift) => shift.id === lastAction.shiftId) ||
        state.shifts.find((shift) => matchesShiftPayload(shift, lastAction.after)) ||
        null;
      if (!targetShift) {
        showToast("刚才修改的排班已经不存在了。", "info");
        state.history.push(lastAction);
        return;
      }
      await updateShift(targetShift.id, lastAction.before, {
        recordHistory: false,
        previousShift: targetShift,
        successMessage: "已撤回修改。",
      });
      return;
    }
  } catch (error) {
    state.history.push(lastAction);
    showToast(error.message, "error");
  }
}

function handleGlobalKeydown(event) {
  if (event.repeat || isTextEntryTarget(event.target) || state.drag) {
    return;
  }

  if (event.ctrlKey || event.metaKey) {
    if (event.altKey) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === "c") {
      if (!getSelectedShift()) {
        return;
      }
      event.preventDefault();
      copySelectedShift();
      return;
    }

    if (key === "v") {
      if (!state.clipboard) {
        return;
      }
      event.preventDefault();
      void pasteClipboardToSelectedSlot();
      return;
    }

    if (key === "z") {
      event.preventDefault();
      void undoLastAction();
    }
    return;
  }

  if (
    event.key === "Delete" ||
    event.key === "Del" ||
    event.code === "Delete" ||
    event.key === "Backspace" ||
    event.code === "Backspace"
  ) {
    const shift = getSelectedShift();
    if (!shift) {
      return;
    }
    event.preventDefault();
    void deleteShiftById(shift.id, {
      recordHistory: true,
      requireConfirm: false,
      shiftSnapshot: shift,
      successMessage: "排班已删除，可 Ctrl+Z 撤回。",
    });
  }
}

function getSnappedMinutesFromPointer(clientY, trackRect) {
  const relativeY = clamp(clientY - trackRect.top, 0, TOTAL_SLOTS * SLOT_HEIGHT - SLOT_HEIGHT);
  const slotIndex = roundToStep(relativeY / SLOT_HEIGHT, 1);
  return clamp(START_MINUTES + slotIndex * SLOT_MINUTES, START_MINUTES, END_MINUTES - SLOT_MINUTES);
}

function findDayIndexFromPointer(clientX, dayRects) {
  const matchedIndex = dayRects.findIndex((rect) => clientX >= rect.left && clientX <= rect.right);
  if (matchedIndex >= 0) {
    return matchedIndex;
  }
  if (!dayRects.length) {
    return 0;
  }
  if (clientX < dayRects[0].left) {
    return 0;
  }
  return dayRects.length - 1;
}

function buildDragGhost(sourceElement) {
  const ghost = sourceElement.cloneNode(true);
  ghost.classList.add("drag-ghost");
  return ghost;
}

function buildCreatePreview() {
  const preview = document.createElement("div");
  preview.className = "week-event week-selection-preview";
  preview.setAttribute("aria-hidden", "true");
  preview.innerHTML = `
    <span class="week-event-time"></span>
    <strong></strong>
    <span class="week-event-meta">拖拽创建</span>
  `;
  return preview;
}

function updateDragGhost() {
  if (!state.drag || state.drag.kind !== "event") {
    return;
  }

  const { ghost, containerRect, dayRects, previewStart, previewEnd, previewDayIndex, shift } = state.drag;
  const startMinutes = minutesSinceDayStart(previewStart);
  const endMinutes = minutesSinceDayStart(previewEnd);
  const top = ((startMinutes - START_MINUTES) / SLOT_MINUTES) * SLOT_HEIGHT;
  const height = Math.max(((endMinutes - startMinutes) / SLOT_MINUTES) * SLOT_HEIGHT, SLOT_HEIGHT);
  const dayRect = dayRects[previewDayIndex];
  const left = dayRect.left - containerRect.left + 4;
  const width = Math.max(dayRect.width - 8, 80);

  ghost.style.left = `${left}px`;
  ghost.style.top = `${top}px`;
  ghost.style.width = `${width}px`;
  ghost.style.height = `${height}px`;
  ghost.querySelector(".week-event-time").textContent = `${formatShortTime(previewStart)} - ${formatShortTime(
    previewEnd
  )}`;
  ghost.querySelector(".week-event-meta").textContent = `${shift.work_name} · ${formatShortTime(previewStart)}`;
}

function updateCreatePreview() {
  if (!state.drag || state.drag.kind !== "create") {
    return;
  }

  const { previewElement, previewStart, previewEnd, dayRect, containerRect } = state.drag;
  const startMinutes = minutesSinceDayStart(previewStart);
  const endMinutes = minutesSinceDayStart(previewEnd);
  const top = ((startMinutes - START_MINUTES) / SLOT_MINUTES) * SLOT_HEIGHT;
  const height = Math.max(((endMinutes - startMinutes) / SLOT_MINUTES) * SLOT_HEIGHT, SLOT_HEIGHT);
  const left = dayRect.left - containerRect.left + 4;
  const width = Math.max(dayRect.width - 8, 80);

  previewElement.style.left = `${left}px`;
  previewElement.style.top = `${top}px`;
  previewElement.style.width = `${width}px`;
  previewElement.style.height = `${height}px`;
  previewElement.querySelector(".week-event-time").textContent = `${formatShortTime(
    previewStart
  )} - ${formatShortTime(previewEnd)}`;
  previewElement.querySelector("strong").textContent = state.template.work_name || "新排班";
}

function clearDragState() {
  if (!state.drag) {
    return;
  }

  if (state.drag.kind === "event") {
    state.drag.sourceElement.classList.remove("drag-source");
    state.drag.ghost.remove();
  } else {
    state.drag.previewElement.remove();
  }
  document.body.classList.remove("is-dragging");
  window.removeEventListener("pointermove", handleDragMove);
  window.removeEventListener("pointerup", handleDragEnd);
  window.removeEventListener("pointercancel", handleDragEnd);
  state.drag = null;
}

function beginWeekEventInteraction(pointerEvent, shift, dayIndex, sourceElement) {
  if (pointerEvent.button !== 0) {
    return;
  }

  let mode = "move";
  if (pointerEvent.target.closest(".week-event-resize.is-top")) {
    mode = "resize-start";
  } else if (pointerEvent.target.closest(".week-event-resize.is-bottom")) {
    mode = "resize-end";
  }
  const weekStart = startOfWeek(state.selectedDate);
  const containerRect = elements.weekColumns.getBoundingClientRect();
  const dayRects = Array.from(elements.weekColumns.querySelectorAll(".week-day-column")).map((column) =>
    column.getBoundingClientRect()
  );
  const previewStart = new Date(shift.start_dt);
  const previewEnd = new Date(shift.end_dt);
  const ghost = buildDragGhost(sourceElement);

  sourceElement.classList.add("drag-source");
  elements.weekColumns.appendChild(ghost);

  state.drag = {
    kind: "event",
    shift,
    mode,
    sourceElement,
    ghost,
    containerRect,
    dayRects,
    weekStart,
    originClientX: pointerEvent.clientX,
    originClientY: pointerEvent.clientY,
    originDayIndex: dayIndex,
    originStartMinutes: minutesSinceDayStart(shift.start_dt),
    originEndMinutes: minutesSinceDayStart(shift.end_dt),
    durationMinutes: minutesSinceDayStart(shift.end_dt) - minutesSinceDayStart(shift.start_dt),
    previewStart,
    previewEnd,
    previewDayIndex: dayIndex,
    moved: false,
  };

  updateDragGhost();
  document.body.classList.add("is-dragging");
  window.addEventListener("pointermove", handleDragMove);
  window.addEventListener("pointerup", handleDragEnd);
  window.addEventListener("pointercancel", handleDragEnd);
  pointerEvent.preventDefault();
}

function beginWeekGridSelection(pointerEvent, dayDate, dayIndex, trackElement, eventLayer) {
  if (pointerEvent.button !== 0) {
    return;
  }

  syncTemplateFromForm();
  const previewElement = buildCreatePreview();
  const trackRect = trackElement.getBoundingClientRect();
  const anchorMinutes = getSnappedMinutesFromPointer(pointerEvent.clientY, trackRect);
  const previewStart = buildDateTime(dayDate, anchorMinutes);
  const previewEnd = buildDateTime(dayDate, anchorMinutes + SLOT_MINUTES);

  eventLayer.appendChild(previewElement);
  state.drag = {
    kind: "create",
    dayDate,
    dayIndex,
    trackElement,
    previewElement,
    containerRect: elements.weekColumns.getBoundingClientRect(),
    dayRect: trackElement.closest(".week-day-column").getBoundingClientRect(),
    originClientX: pointerEvent.clientX,
    originClientY: pointerEvent.clientY,
    anchorMinutes,
    previewStart,
    previewEnd,
    moved: false,
  };

  updateCreatePreview();
  document.body.classList.add("is-dragging");
  window.addEventListener("pointermove", handleDragMove);
  window.addEventListener("pointerup", handleDragEnd);
  window.addEventListener("pointercancel", handleDragEnd);
  pointerEvent.preventDefault();
}

function handleDragMove(pointerEvent) {
  if (!state.drag) {
    return;
  }

  if (state.drag.kind === "create") {
    const moveDistance =
      Math.abs(pointerEvent.clientY - state.drag.originClientY) +
      Math.abs(pointerEvent.clientX - state.drag.originClientX);
    if (moveDistance > DRAG_THRESHOLD) {
      state.drag.moved = true;
    }

    const trackRect = state.drag.trackElement.getBoundingClientRect();
    const currentMinutes = getSnappedMinutesFromPointer(pointerEvent.clientY, trackRect);
    let startMinutes = state.drag.anchorMinutes;
    let endMinutes = state.drag.anchorMinutes + SLOT_MINUTES;

    if (currentMinutes >= state.drag.anchorMinutes) {
      endMinutes = clamp(currentMinutes + SLOT_MINUTES, startMinutes + SLOT_MINUTES, END_MINUTES);
    } else {
      startMinutes = currentMinutes;
      endMinutes = clamp(state.drag.anchorMinutes + SLOT_MINUTES, startMinutes + SLOT_MINUTES, END_MINUTES);
    }

    state.drag.previewStart = buildDateTime(state.drag.dayDate, startMinutes);
    state.drag.previewEnd = buildDateTime(state.drag.dayDate, endMinutes);
    updateCreatePreview();
    return;
  }

  const deltaY = pointerEvent.clientY - state.drag.originClientY;
  const deltaMinutes = roundToStep((deltaY / SLOT_HEIGHT) * SLOT_MINUTES, SLOT_MINUTES);
  const moveDistance =
    Math.abs(pointerEvent.clientY - state.drag.originClientY) +
    Math.abs(pointerEvent.clientX - state.drag.originClientX);
  if (moveDistance > DRAG_THRESHOLD) {
    state.drag.moved = true;
  }

  if (state.drag.mode === "move") {
    const previewDayIndex = findDayIndexFromPointer(pointerEvent.clientX, state.drag.dayRects);
    const dayDate = addDays(state.drag.weekStart, previewDayIndex);
    const nextStartMinutes = clamp(
      state.drag.originStartMinutes + deltaMinutes,
      START_MINUTES,
      END_MINUTES - state.drag.durationMinutes
    );

    state.drag.previewDayIndex = previewDayIndex;
    state.drag.previewStart = buildDateTime(dayDate, nextStartMinutes);
    state.drag.previewEnd = buildDateTime(dayDate, nextStartMinutes + state.drag.durationMinutes);
  } else if (state.drag.mode === "resize-start") {
    const nextStartMinutes = clamp(
      state.drag.originStartMinutes + deltaMinutes,
      START_MINUTES,
      state.drag.originEndMinutes - SLOT_MINUTES
    );
    state.drag.previewDayIndex = state.drag.originDayIndex;
    state.drag.previewStart = buildDateTime(state.drag.shift.start_dt, nextStartMinutes);
    state.drag.previewEnd = new Date(state.drag.shift.end_dt);
  } else {
    const nextEndMinutes = clamp(
      state.drag.originEndMinutes + deltaMinutes,
      state.drag.originStartMinutes + SLOT_MINUTES,
      END_MINUTES
    );
    state.drag.previewDayIndex = state.drag.originDayIndex;
    state.drag.previewStart = new Date(state.drag.shift.start_dt);
    state.drag.previewEnd = buildDateTime(state.drag.previewStart, nextEndMinutes);
  }

  updateDragGhost();
}

async function handleDragEnd() {
  if (!state.drag) {
    return;
  }

  const dragState = state.drag;
  const shouldCommit = dragState.moved;
  clearDragState();

  if (!shouldCommit) {
    return;
  }

  state.suppressClickUntil = Date.now() + 250;

  if (dragState.kind === "create") {
    const startMinutes = minutesSinceDayStart(dragState.previewStart);
    const endMinutes = minutesSinceDayStart(dragState.previewEnd);
    await createShiftFromRange(dragState.dayDate, startMinutes, endMinutes);
    return;
  }

  try {
    await updateShift(
      dragState.shift.id,
      {
        work_name: dragState.shift.work_name,
        start_dt: toLocalDateTimeString(dragState.previewStart),
        end_dt: toLocalDateTimeString(dragState.previewEnd),
        break_minutes: dragState.shift.break_minutes,
        weekday_rate: dragState.shift.weekday_rate,
        weekend_rate: dragState.shift.weekend_rate,
        is_vacation: dragState.shift.is_vacation,
      },
      {
        previousShift: dragState.shift,
        successMessage:
          dragState.mode === "move"
            ? "排班时间已拖动更新。"
            : dragState.mode === "resize-start"
              ? "排班开始时间已调整。"
              : "排班结束时间已调整。",
      }
    );
  } catch (error) {
    showToast(error.message, "error");
    await refreshData();
  }
}

function setCalendarView(view) {
  state.currentView = view;
  if (view !== "week") {
    state.selectedSlot = null;
  }
  if (view === "week") {
    state.currentMonth = startOfMonth(state.selectedDate);
  }
  render();
}

function goToPreviousRange() {
  if (state.currentView === "month") {
    state.currentMonth = addMonths(state.currentMonth, -1);
    if (state.selectedDate.getMonth() !== state.currentMonth.getMonth()) {
      state.selectedDate = startOfMonth(state.currentMonth);
    }
  } else {
    state.selectedDate = addDays(state.selectedDate, -7);
    state.currentMonth = startOfMonth(state.selectedDate);
  }
  state.selectedSlot = null;
  render();
}

function goToNextRange() {
  if (state.currentView === "month") {
    state.currentMonth = addMonths(state.currentMonth, 1);
    if (state.selectedDate.getMonth() !== state.currentMonth.getMonth()) {
      state.selectedDate = startOfMonth(state.currentMonth);
    }
  } else {
    state.selectedDate = addDays(state.selectedDate, 7);
    state.currentMonth = startOfMonth(state.selectedDate);
  }
  state.selectedSlot = null;
  render();
}

function bindEvents() {
  elements.prevNavButton.addEventListener("click", goToPreviousRange);
  elements.nextNavButton.addEventListener("click", goToNextRange);
  elements.monthViewButton.addEventListener("click", () => setCalendarView("month"));
  elements.weekViewButton.addEventListener("click", () => setCalendarView("week"));
  document.addEventListener("keydown", handleGlobalKeydown, true);

  elements.todayJumpButton.addEventListener("click", () => {
    state.selectedDate = startOfDay(new Date());
    state.currentMonth = startOfMonth(state.selectedDate);
    state.selectedSlot = null;
    render();
  });

  elements.quickCreateButton.addEventListener("click", async () => {
    await createShiftFromTemplate(state.selectedDate);
  });

  elements.templateForm.addEventListener("input", () => {
    syncTemplateFromForm();
  });

  elements.inspectorForm.addEventListener("submit", handleInspectorSave);
  elements.deleteShiftButton.addEventListener("click", handleDeleteSelectedShift);
  elements.clearSelectionButton.addEventListener("click", () => {
    state.selectedShiftId = null;
    state.selectedSlot = null;
    renderInspector();
    if (state.currentView === "week") {
      renderWeekView();
    }
  });
}

async function init() {
  bindEvents();
  await refreshData({ keepTemplate: false });
}

init().catch((error) => {
  showToast(error.message || "初始化失败。", "error");
});
