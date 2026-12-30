import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('staff dashboard uses vertical sidebar, public keeps top header', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('function StaffShell'), 'StaffShell layout exists');
  // Desktop vertical sidebar, sticky full height, collapsible to icons.
  assert.ok(app.includes('sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-surface'));
  assert.ok(app.includes("collapsed ? 'w-16' : 'w-60'"), 'compact collapsible widths');
  assert.ok(app.includes('Collapse sidebar') && app.includes('Expand sidebar'));
  // Vertical menu with icons, brand-soft active state.
  assert.ok(app.includes('aria-label="Staff dashboard menu"'));
  assert.ok(app.includes("active ? 'bg-brand-soft font-bold text-brand"), 'active state brand-soft/brand');
  assert.ok(app.includes('staffNav(institution)'), 'menu from staffNav for both interfaces');
  // Compact grouped menu: dense desktop rows, 44px mobile tap targets, group headings.
  assert.ok(app.includes('lg:min-h-[34px]') && app.includes('min-h-11'), 'dense desktop, 44px mobile rows');
  assert.ok(app.includes('i.group'), 'grouped menu sections');
  const staffSrc = read('src/pages/Staff.tsx');
  for (const g of ['Overview', 'Attendance', 'Reports', 'Organisation']) {
    assert.ok(staffSrc.includes(`group: '${g}'`), `${g} group in staffNav`);
  }
  const sup = read('src/pages/Super.tsx');
  assert.ok(sup.includes("collapsed ? 'w-16' : 'w-60'"), 'Super Admin compact collapsible sidebar');
  assert.ok(sup.includes('lg:min-h-[34px]'), 'Super Admin dense rows');
  // Logo/org at top, account + logout at bottom.
  assert.ok(app.includes('ATTENDIX') && app.includes('organisation?.invite_code'));
  assert.ok(app.includes('user.name') && app.includes('View public site') && app.includes('Logout'));
  // Mobile hamburger drawer.
  assert.ok(app.includes('Open dashboard menu') && app.includes('role="dialog"'));
  assert.ok(app.includes('max-w-[85vw]'), 'drawer width');
  // Staff routes render inside shell only when signed in; no horizontal staff nav remains.
  assert.ok(app.includes("if (staffRoute && user && (user.role !== 'super_admin' || managing))"),
    'staff shell for staff and Super Admin manage mode');
  assert.ok(app.includes('Super Admin managing'), 'manage-mode banner in staff shell');
  assert.ok(app.includes('Exit manage mode'), 'exit manage mode control');
  assert.ok(app.includes('<StaffShell>{routes}</StaffShell>'));
  assert.ok(!app.includes('overflow-x-auto px-4 py-2'), 'old horizontal staff menu removed');
  // Public header/menu unchanged.
  const labels = [...app.matchAll(/\{ to: '[^']+', label: '([^']+)' \}/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Register', 'Check-in', 'Digital ID', 'Methodology', 'Help']);
});

test('sidebar menu items cover institution and company flows, no dead items', () => {
  const staff = read('src/pages/Staff.tsx');
  for (const label of ['Dashboard', 'Student Register', 'Employees', 'Courses', 'Teams & shifts',
    'Sessions', 'Live board', 'Flag review', 'History', 'Course reports', 'Payroll summary',
    'Insights', 'Analysis', 'Departments & staff', 'Units & staff', 'Audit log', 'Settings']) {
    assert.ok(staff.includes(`label: '${label}'`) || staff.includes(`'${label}'`), `${label} in staffNav`);
  }
  const app = read('src/App.tsx');
  for (const route of ['/app', '/app/courses', '/app/teams', '/app/members', '/app/sessions',
    '/app/board', '/app/history', '/app/reports', '/app/insights', '/app/analysis',
    '/app/structure', '/app/audit', '/app/settings']) {
    assert.ok(app.includes(`path="${route}"`), `${route} route exists`);
  }
});
