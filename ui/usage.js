// The plan's usage limits, as the Claude usage widget reads them: what its Claude Code status line saves (Claude Code
// gives rate_limits only to status lines). Pure: app.js draws it.

// [key, name, short name (as Claude's status line writes it), length]
export const WINDOWS = [['five_hour', '5-hour', '5h', 5 * 3600e3], ['seven_day', 'Weekly', '7d', 7 * 86400e3]];

// When the limit fills at this window's average pace so far; null unless that comes before the reset (or it's too early
// in the window to judge the pace). As the widget works it out.
export function fullAt(used, resetsAt, span, now) {
  const elapsed = now - (resetsAt - span);
  if (now >= resetsAt || used <= 0 || used >= 100 || elapsed < span / 20) return null;
  const full = now + elapsed * ((100 - used) / used);
  return full < resetsAt ? full : null;
}

const pad = (n) => String(n).padStart(2, '0');
// 14:05 today, "Thu 16:00" another day.
export function at(t, now = Date.now()) {
  const d = new Date(t);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}
// "3d 4h", "2h 10m", "12m".
export function until(t, now = Date.now()) {
  const m = Math.max(1, Math.round((t - now) / 60e3));
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

// One window's line: its numbers and words, or null without data.
export function describe(limit, label, span, now = Date.now()) {
  if (!Number.isFinite(limit?.used_percentage) || !Number.isFinite(limit?.resets_at)) return null;
  const resets = limit.resets_at * 1000;
  // Claude Code stops sending a window once it resets: until fresh data, a passed reset means 0 %.
  const reset = now >= resets;
  const used = reset ? 0 : Math.min(100, Math.max(0, limit.used_percentage));
  const full = fullAt(used, resets, span, now);
  return {
    label,
    used,
    level: used >= 85 ? 'high' : used >= 60 ? 'mid' : 'low',
    pct: `${Math.round(used)}%`,
    when: reset ? 'reset' : full ? `full ~${at(full, now)}` : `resets ${at(resets, now)}`,
    warn: !!full,
    title: reset ? `${label} limit: reset, waiting for new numbers`
      : `${label} limit: ${Math.round(used)}% used, resets ${at(resets, now)} (in ${until(resets, now)})${full ? `. At this pace it's full ~${at(full, now)}` : ''}`,
  };
}
