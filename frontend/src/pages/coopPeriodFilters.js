// Both Staff queues use the same real period catalogue and explicit legacy selection.
export function periodQuery(year, semester) {
  return year === 'legacy' ? { period: 'legacy' } : { ...(year && { academic_year: year }), ...(semester && { semester }) };
}
export function populatePeriodFilters(year, semester, periods) {
  const selectedYear = year.value, selectedSemester = semester.value;
  const years = [...new Set(periods.map(row => String(row.academic_year)))];
  year.replaceChildren(new Option('ทุกปีการศึกษา', ''), new Option('ไม่ระบุรอบ (Legacy)', 'legacy'), ...years.map(value => new Option(value, value)));
  year.value = selectedYear;
  const semesters = [...new Set(periods.filter(row => !year.value || String(row.academic_year) === year.value).map(row => String(row.semester)))];
  semester.replaceChildren(new Option('ทุกภาคเรียน', ''), ...semesters.map(value => new Option(value, value)));
  semester.value = semesters.includes(selectedSemester) ? selectedSemester : '';
  semester.disabled = year.value === 'legacy';
}
