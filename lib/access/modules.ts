// Optional product modules. An organisation's plan decides which are on.
// Core features (members, registration, attendance, billing) are always on.

export const MODULE_KEYS = ["nutrition", "reports"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

type ModuleDef = {
  name: string;
  description: string;
  /** Modules that must also be on. */
  requires: ModuleKey[];
  /** False = not assignable to any plan yet. */
  offered: boolean;
};

export const MODULES: Record<ModuleKey, ModuleDef> = {
  nutrition: {
    name: "Nutrition evaluation",
    description: "Body-composition assessments, nutrition report PDF and share links",
    requires: [],
    offered: true,
  },
  reports: {
    name: "Reports and forecast",
    description: "Attendance, revenue, renewals and forecast across clubs",
    requires: [],
    offered: true,
  },
};
export const OFFERED_MODULE_KEYS = MODULE_KEYS.filter((key) => MODULES[key].offered);

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}

/** Validates a plan's module selection. Returns a user-facing problem, or null. */
export function validateModuleSelection(selected: readonly string[]): string | null {
  for (const key of selected) {
    if (!isModuleKey(key)) return `Unknown module "${key}"`;
    if (!MODULES[key].offered) return `${MODULES[key].name} is not available yet`;
    for (const dependency of MODULES[key].requires) {
      if (!selected.includes(dependency)) {
        return `${MODULES[key].name} requires ${MODULES[dependency].name}`;
      }
    }
  }
  return null;
}
