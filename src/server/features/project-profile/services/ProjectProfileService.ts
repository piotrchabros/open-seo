import { ProjectProfileRepository } from "@/server/features/project-profile/repositories/ProjectProfileRepository";
import {
  EMPTY_PROJECT_PROFILE,
  type ProjectProfile,
} from "@/types/schemas/projectProfile";

async function getProfile(projectId: string): Promise<ProjectProfile> {
  const { profile, links } =
    await ProjectProfileRepository.getProfile(projectId);
  if (!profile) return EMPTY_PROJECT_PROFILE;
  return {
    legalName: profile.legalName,
    street: profile.street,
    locality: profile.locality,
    region: profile.region,
    postalCode: profile.postalCode,
    phone: profile.phone,
    logoUrl: profile.logoUrl,
    countryCode: profile.countryCode,
    email: profile.email,
    foundingDate: profile.foundingDate,
    sameAs: links,
  };
}

async function updateProfile(
  projectId: string,
  profile: ProjectProfile,
): Promise<ProjectProfile> {
  const saved = { ...profile, sameAs: [...new Set(profile.sameAs)] };
  await ProjectProfileRepository.saveProfile(projectId, saved, {
    updatedAt: new Date().toISOString(),
    updatedBy: "user",
  });
  return saved;
}

export const ProjectProfileService = { getProfile, updateProfile };
