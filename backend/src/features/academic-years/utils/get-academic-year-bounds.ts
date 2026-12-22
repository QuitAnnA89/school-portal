export function getAcademicYearBounds(startYear: number) {
  return {
    minDate: `${startYear}-09-01`,
    maxDate: `${startYear + 1}-08-31`,
  };
}
