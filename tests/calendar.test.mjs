import { vi, describe, it, expect, beforeEach } from 'vitest';
import { createStore } from './mockStore.mjs';
import { createToken } from '../netlify/functions/_utils.mjs';

const storeMap = {};

vi.mock('@netlify/blobs', () => ({
  getStore: ({ name }) => storeMap[name],
}));

const { default: handler } = await import('../netlify/functions/tasks.mjs');

const USER_ID = 'u1';
const TOKEN = createToken(USER_ID);

function req(method, id, action, body = null, queryString = '') {
  const base = action
    ? `http://localhost/api/tasks/${id}/${action}`
    : id
    ? `http://localhost/api/tasks/${id}${queryString}`
    : 'http://localhost/api/tasks';
  return new Request(base, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function ctx(id = undefined, action = undefined) {
  return { params: { id, action } };
}

async function json(res) { return res.json(); }

function task(overrides = {}) {
  return {
    id: 'task1', userId: USER_ID, name: 'Run', points: 5, days: [1, 2, 3, 4, 5],
    approvalStatus: 'none', approvedBy: null, activeApprovalId: null,
    createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  storeMap.users = createStore({ [`user:${USER_ID}`]: { id: USER_ID, username: 'alice' } });
  storeMap.tasks = createStore();
  storeMap.approvals = createStore();
  storeMap.points = createStore();
  storeMap.completions = createStore();
  storeMap.notifications = createStore();
  storeMap.friendships = createStore();
  storeMap.goals = createStore();
});

// ── GET /api/tasks/calendar ───────────────────────────────────────────────────

describe('GET /api/tasks/calendar', () => {
  it('returns empty days when user has no tasks', async () => {
    storeMap.tasks = createStore({ [`user_tasks:${USER_ID}`]: [] });
    const res = await handler(req('GET', 'calendar', undefined, null, '?month=2025-01'), ctx('calendar'));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.data.days).toEqual({});
  });

  it('returns 400 when month param missing', async () => {
    const res = await handler(req('GET', 'calendar', undefined, null, ''), ctx('calendar'));
    expect(res.status).toBe(400);
  });

  it('returns 400 when month param invalid format', async () => {
    const res = await handler(req('GET', 'calendar', undefined, null, '?month=01-2025'), ctx('calendar'));
    expect(res.status).toBe(400);
  });

  it('counts recurring task scheduled days in month', async () => {
    // Mon-Fri task created before Jan 2025 — should appear on every weekday in Jan
    const t = task({ days: [1, 2, 3, 4, 5], createdAt: '2024-12-01T00:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });
    storeMap.completions = createStore({ 'task_completions:task1': [] });

    const res = await handler(req('GET', 'calendar', undefined, null, '?month=2025-01'), ctx('calendar'));
    const body = await json(res);
    expect(res.status).toBe(200);

    // Jan 6 2025 = Monday → should be scheduled, 0 completed
    expect(body.data.days['2025-01-06']).toEqual({ scheduled: 1, completed: 0 });
    // Jan 5 2025 = Sunday → not scheduled for this Mon-Fri task
    expect(body.data.days['2025-01-05']).toBeUndefined();
  });

  it('counts completed tasks correctly', async () => {
    const t = task({ days: [1, 2, 3, 4, 5], createdAt: '2024-12-01T00:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });
    storeMap.completions = createStore({
      'task_completions:task1': [
        { date: '2025-01-06', points: 5, approvedPoints: 0 },
        { date: '2025-01-07', points: 5, approvedPoints: 0 },
      ],
    });

    const res = await handler(req('GET', 'calendar', undefined, null, '?month=2025-01'), ctx('calendar'));
    const body = await json(res);
    expect(body.data.days['2025-01-06']).toEqual({ scheduled: 1, completed: 1 });
    expect(body.data.days['2025-01-07']).toEqual({ scheduled: 1, completed: 1 });
    expect(body.data.days['2025-01-08']).toEqual({ scheduled: 1, completed: 0 });
  });

  it('does not count recurring task on days before it was created', async () => {
    // Task created Jan 15 — should NOT appear on Jan 6
    const t = task({ days: [1], createdAt: '2025-01-15T00:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });
    storeMap.completions = createStore({ 'task_completions:task1': [] });

    const res = await handler(req('GET', 'calendar', undefined, null, '?month=2025-01'), ctx('calendar'));
    const body = await json(res);
    // Jan 6 is Monday but task created Jan 15
    expect(body.data.days['2025-01-06']).toBeUndefined();
    // Jan 20 is Monday and task created Jan 15 — should appear
    expect(body.data.days['2025-01-20']).toEqual({ scheduled: 1, completed: 0 });
  });

  it('one-time task appears only on its created date', async () => {
    const t = task({ days: [], createdAt: '2025-01-10T09:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });
    storeMap.completions = createStore({ 'task_completions:task1': [] });

    const res = await handler(req('GET', 'calendar', undefined, null, '?month=2025-01'), ctx('calendar'));
    const body = await json(res);
    expect(body.data.days['2025-01-10']).toEqual({ scheduled: 1, completed: 0 });
    expect(body.data.days['2025-01-09']).toBeUndefined();
    expect(body.data.days['2025-01-11']).toBeUndefined();
  });
});

// ── GET /api/tasks/history ────────────────────────────────────────────────────

describe('GET /api/tasks/history', () => {
  it('returns empty tasks when none scheduled for date', async () => {
    // Mon-Fri task — query on a Sunday
    const t = task({ days: [1, 2, 3, 4, 5], createdAt: '2024-12-01T00:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });

    // Jan 5 2025 = Sunday
    const res = await handler(req('GET', 'history', undefined, null, '?date=2025-01-05'), ctx('history'));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.data.tasks).toEqual([]);
    expect(body.data.date).toBe('2025-01-05');
  });

  it('returns 400 when date param missing', async () => {
    const res = await handler(req('GET', 'history', undefined, null, ''), ctx('history'));
    expect(res.status).toBe(400);
  });

  it('returns tasks scheduled for that date with completedOnDate false when not done', async () => {
    // Jan 6 2025 = Monday
    const t = task({ days: [1], createdAt: '2024-12-01T00:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });
    storeMap.completions = createStore();

    const res = await handler(req('GET', 'history', undefined, null, '?date=2025-01-06'), ctx('history'));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.data.tasks).toHaveLength(1);
    expect(body.data.tasks[0].completedOnDate).toBe(false);
    expect(body.data.tasks[0].completedPoints).toBe(0);
  });

  it('marks task as completedOnDate when completion record exists', async () => {
    const t = task({ days: [1], createdAt: '2024-12-01T00:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });
    storeMap.completions = createStore({
      [`completion:${USER_ID}:2025-01-06:task1`]: {
        taskId: 'task1', userId: USER_ID, date: '2025-01-06',
        points: 5, approvedPoints: 0, completedAt: '2025-01-06T10:00:00.000Z',
      },
    });

    const res = await handler(req('GET', 'history', undefined, null, '?date=2025-01-06'), ctx('history'));
    const body = await json(res);
    expect(body.data.tasks[0].completedOnDate).toBe(true);
    expect(body.data.tasks[0].completedPoints).toBe(5);
  });

  it('one-time task appears only on its created date', async () => {
    const t = task({ days: [], createdAt: '2025-01-10T09:00:00.000Z' });
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });

    const res1 = await handler(req('GET', 'history', undefined, null, '?date=2025-01-10'), ctx('history'));
    const b1 = await json(res1);
    expect(b1.data.tasks).toHaveLength(1);

    const res2 = await handler(req('GET', 'history', undefined, null, '?date=2025-01-11'), ctx('history'));
    const b2 = await json(res2);
    expect(b2.data.tasks).toHaveLength(0);
  });

  it('does not return recurring task for dates before its creation', async () => {
    const t = task({ days: [1], createdAt: '2025-01-13T00:00:00.000Z' }); // created Jan 13
    storeMap.tasks = createStore({
      [`user_tasks:${USER_ID}`]: ['task1'],
      'task:task1': t,
    });

    // Jan 6 is a Monday but task was created Jan 13
    const res = await handler(req('GET', 'history', undefined, null, '?date=2025-01-06'), ctx('history'));
    const body = await json(res);
    expect(body.data.tasks).toHaveLength(0);
  });
});
