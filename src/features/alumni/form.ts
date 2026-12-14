import { isIndustry, type IndustryKey } from './labels';

export const ALUMNI_LIMITS = { short: 80, long: 120 } as const;

export interface AlumniProfileValues {
  degree: string;
  major: string;
  currentCity: string;
  industry: IndustryKey | null;
  employer: string;
  position: string;
  showInNetwork: boolean;
}

export interface AlumniProfileFields {
  degree: string | null;
  major: string | null;
  current_city: string | null;
  industry: IndustryKey | null;
  employer: string | null;
  position: string | null;
  show_in_network: boolean;
}

export type AlumniProfileErrors = Partial<Record<keyof AlumniProfileValues, string>>;

export function emptyAlumniProfile(): AlumniProfileValues {
  return {
    degree: '',
    major: '',
    currentCity: '',
    industry: null,
    employer: '',
    position: '',
    showInNetwork: false,
  };
}

export function alumniProfileToForm(row: {
  degree: string | null;
  major: string | null;
  current_city: string | null;
  industry: string | null;
  employer: string | null;
  position: string | null;
  show_in_network: boolean;
}): AlumniProfileValues {
  return {
    degree: row.degree ?? '',
    major: row.major ?? '',
    currentCity: row.current_city ?? '',
    industry: isIndustry(row.industry) ? row.industry : null,
    employer: row.employer ?? '',
    position: row.position ?? '',
    showInNetwork: row.show_in_network,
  };
}

function clean(value: string): string | null {
  const t = value.trim().replace(/\s+/g, ' ');
  return t ? t : null;
}

export function validateAlumniProfile(values: AlumniProfileValues): {
  errors: AlumniProfileErrors;
  fields: AlumniProfileFields | null;
} {
  const errors: AlumniProfileErrors = {};
  const short = ['degree', 'major', 'currentCity'] as const;
  for (const key of short) {
    if (values[key].trim().length > ALUMNI_LIMITS.short) {
      errors[key] = `Keep it under ${ALUMNI_LIMITS.short} characters.`;
    }
  }
  const long = ['employer', 'position'] as const;
  for (const key of long) {
    if (values[key].trim().length > ALUMNI_LIMITS.long) {
      errors[key] = `Keep it under ${ALUMNI_LIMITS.long} characters.`;
    }
  }
  if (values.industry !== null && !isIndustry(values.industry)) {
    errors.industry = 'Choose an industry from the list.';
  }
  if (Object.keys(errors).length > 0) return { errors, fields: null };
  return {
    errors,
    fields: {
      degree: clean(values.degree),
      major: clean(values.major),
      current_city: clean(values.currentCity),
      industry: values.industry,
      employer: clean(values.employer),
      position: clean(values.position),
      show_in_network: values.showInNetwork,
    },
  };
}
