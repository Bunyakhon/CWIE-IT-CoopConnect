// Presentation only: move the existing DOM once so each workflow keeps its
// controls, listeners, draft and API lifecycle. No data or eligibility is shared.
export function mountStudentPlacementTabs({ document, onNavigate }) {
  const groups = [
    { parent: 'panel-evaluate', extra: 'panel-company-recommendation', primary: 'studentEvaluationTab', merged: true },
    { parent: 'panel-daily', extra: 'panel-work-location', primary: 'studentWorkLogTab', routes: ['panel-mentor', 'panel-daily'], labels: ['ข้อมูลการปฏิบัติงาน', 'บันทึกการปฏิบัติงาน'], icons: ['briefcase', 'clipboard-list'] },
  ];
  for (const group of groups) {
    const parent = document.getElementById(group.parent), extra = document.getElementById(group.extra);
    parent.classList.add('student-placement-group');
    const primary = document.createElement('div'); primary.id = group.primary;
    const header = parent.querySelector('.panel-header');
    for (const child of [...parent.children]) if (child !== header) primary.append(child);
    extra.classList.remove('content-panel');
    if (group.merged) { group.panels = [primary, extra]; parent.append(primary, extra); select(group.parent); continue; }
    const tabs = document.createElement('div'); tabs.className = 'student-placement-tabs';
    tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'บันทึกการปฏิบัติงาน');
    const mentor = document.getElementById('panel-mentor'); mentor.classList.remove('content-panel'); mentor.setAttribute('aria-labelledby', 'studentWorkMentorHeading');
    const details = document.getElementById('mentorDetails'), editor = document.querySelector('#mentorForm .mentor-form-grid');
    for (const id of ['mentorVerificationStatusItem', 'mentorFirstName', 'mentorLastName', 'mentorPosition', 'mentorEmail']) {
      const item = document.getElementById(id)?.closest('.info-item'); if (item) details.append(item);
    }
    for (const id of ['mentorFormFirstName', 'mentorFormLastName', 'mentorFormPosition', 'mentorFormEmail']) {
      const item = document.getElementById(id)?.closest('.form-group'); if (item) editor.append(item);
    }
    const information = document.createElement('section'); information.id = 'studentWorkInfoTab'; information.className = 'section-card student-work-info-card';
    information.append(mentor, extra);
    group.panels = [information, primary]; group.buttons = [];
    group.panels.forEach((panel, index) => {
      const tab = document.createElement('button'); tab.type = 'button'; tab.id = `${panel.id}Button`;
      const icon = document.createElement('i'); icon.className = `fa-solid fa-${group.icons[index]}`; icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span'); label.textContent = group.labels[index]; tab.append(icon, label); tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', tab.id); panel.tabIndex = 0;
      tab.addEventListener('click', () => onNavigate(group.routes[index]));
      tab.addEventListener('keydown', event => {
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? group.panels.length - 1
          : event.key === 'ArrowLeft' ? (index + group.panels.length - 1) % group.panels.length : event.key === 'ArrowRight' ? (index + 1) % group.panels.length : null;
        if (next === null) return;
        event.preventDefault(); group.buttons[next].focus();
        onNavigate(group.routes[next]);
      });
      group.buttons.push(tab); tabs.append(tab);
    });
    parent.append(tabs, ...group.panels);
    select(group.routes[0]);
  }
  function findGroup(id) { return groups.find(g => g.parent === id || g.extra === id || g.routes?.includes(id) || g.panels?.some(panel => panel.id === id)); }
  function panelIndex(group, id) {
    const route = group.routes?.indexOf(id) ?? -1;
    return route >= 0 ? route : Math.max(0, group.panels?.findIndex(panel => panel.id === id) ?? 0);
  }
  function resolve(id) { return findGroup(id)?.parent || id; }
  function select(id) {
    const group = findGroup(id);
    if (!group?.panels) return;
    if (group.merged) { group.panels.forEach(panel => { panel.hidden = false; }); return; }
    const selected = panelIndex(group, id);
    group.panels.forEach((panel, i) => { panel.hidden = i !== selected; });
    group.buttons.forEach((button, i) => { button.setAttribute('aria-selected', String(i === selected)); button.tabIndex = i === selected ? 0 : -1; });
  }
  function isActive(id) {
    const group = findGroup(id);
    const panel = group?.routes ? group.panels[panelIndex(group, id)] : document.getElementById(id);
    return !!group && document.getElementById(group.parent).classList.contains('active') && !!panel && !panel.hidden;
  }
  function sharesView(first, second) {
    const group = findGroup(first);
    return !!group && group === findGroup(second) && (group.merged || panelIndex(group, first) === panelIndex(group, second));
  }
  return { resolve, select, isActive, sharesView };
}
