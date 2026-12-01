import { createServerFn } from "@tanstack/react-start";
import { ProjectProfileService } from "@/server/features/project-profile/services/ProjectProfileService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import {
  projectProfileProjectSchema,
  updateProjectProfileSchema,
} from "@/types/schemas/projectProfile";

export const getProjectProfile = createServerFn({ method: "GET" })
  .middleware(requireProjectContext)
  .validator(projectProfileProjectSchema)
  .handler(async ({ context }) =>
    ProjectProfileService.getProfile(context.projectId),
  );

export const updateProjectProfile = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(updateProjectProfileSchema)
  .handler(async ({ data, context }) => {
    const { projectId: _projectId, ...profile } = data;
    return ProjectProfileService.updateProfile(context.projectId, profile);
  });
