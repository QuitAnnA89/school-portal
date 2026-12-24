interface TransitionStudent {
  studentId: string;
  name: string;
  lastName: string;
  middleName: string | null;
  fromClassNumber: number;
}

export interface NextYearPreviewResponse {
  currentYearId: number;
  draftYearId: number;
  previewToken: string;
  classes: { id: string; classNumber: number; studentCount: number }[];
  transfers: (TransitionStudent & { toClassNumber: number })[];
  graduates: TransitionStudent[];
  unassigned: TransitionStudent[];
}
