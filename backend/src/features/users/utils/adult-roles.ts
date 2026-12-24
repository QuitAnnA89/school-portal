export const ADULT_ROLES = ['parent', 'teacher'] as const;
export type AdultRole = (typeof ADULT_ROLES)[number];

export const ROLE_GRANTORS = ['deputy', 'director', 'admin'] as const;
