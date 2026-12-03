import { ProjectContextService } from "@/server/features/project-context/services/ProjectContextService";
import {
  CUSTOM_SECTION_KEY_PREFIX,
  PROJECT_CONTEXT_SECTION_KEYS,
  PROJECT_CONTEXT_SECTION_LABELS,
} from "@/types/schemas/projectContext";

/** Readable name of the context section a statement conflicts with. */
export async function sectionLabels(projectId: string, keys: string[]) {
  const customTitles = new Map<string, string>();
  if (keys.some((key) => key.startsWith(CUSTOM_SECTION_KEY_PREFIX))) {
    const context = await ProjectContextService.getProjectContext(projectId);
    for (const custom of context.customSections)
      customTitles.set(
        `${CUSTOM_SECTION_KEY_PREFIX}${custom.slug}`,
        custom.title ?? custom.slug,
      );
  }
  return (key: string) => {
    const typed = PROJECT_CONTEXT_SECTION_KEYS.find((k) => k === key);
    if (typed) return PROJECT_CONTEXT_SECTION_LABELS[typed];
    if (key === "profile") return "Company profile";
    return customTitles.get(key) ?? key;
  };
}
