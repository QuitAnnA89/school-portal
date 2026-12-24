export interface ClassRosterEntryResponse {
  id: string;
  studentId: string;
  name: string;
  lastName: string;
  middleName: string | null;
  startDate: string;
  endDate: string | null;
}
