import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { revalidateLogic } from "@tanstack/react-form";
import { toast } from "sonner";
import { QueryState } from "@/client/components/QueryState";
import { useAppForm } from "@/client/components/form/useAppForm";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  getProjectProfile,
  updateProjectProfile,
} from "@/serverFunctions/projectProfile";
import {
  projectProfileSchema,
  type ProjectProfile,
} from "@/types/schemas/projectProfile";

export const projectProfileQueryOptions = (projectId: string) =>
  queryOptions({
    queryKey: ["project-profile", projectId],
    queryFn: () => getProjectProfile({ data: { projectId } }),
  });

type ProfileValues = {
  legalName: string;
  street: string;
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  phone: string;
  email: string;
  logoUrl: string;
  foundingDate: string;
  sameAs: string;
};

const blankToNull = (value: string) => value.trim() || null;

function toValues(profile: ProjectProfile): ProfileValues {
  return {
    legalName: profile.legalName ?? "",
    street: profile.street ?? "",
    locality: profile.locality ?? "",
    region: profile.region ?? "",
    postalCode: profile.postalCode ?? "",
    countryCode: profile.countryCode ?? "",
    phone: profile.phone ?? "",
    email: profile.email ?? "",
    logoUrl: profile.logoUrl ?? "",
    foundingDate: profile.foundingDate ?? "",
    sameAs: profile.sameAs.join("\n"),
  };
}

function toInput(values: ProfileValues) {
  return {
    legalName: blankToNull(values.legalName),
    street: blankToNull(values.street),
    locality: blankToNull(values.locality),
    region: blankToNull(values.region),
    postalCode: blankToNull(values.postalCode),
    countryCode: blankToNull(values.countryCode),
    phone: blankToNull(values.phone),
    email: blankToNull(values.email),
    logoUrl: blankToNull(values.logoUrl),
    foundingDate: blankToNull(values.foundingDate),
    sameAs: values.sameAs
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  };
}

/** Validates the converted profile and reports each problem on its field. */
function validateValues({ value }: { value: ProfileValues }) {
  const result = projectProfileSchema.safeParse(toInput(value));
  if (result.success) return undefined;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const name = String(issue.path[0]);
    fields[name] ??= issue.message;
  }
  return { fields };
}

/** Business details that Organization and LocalBusiness markup is built from. */
export function ProjectProfileForm({
  projectId,
  onSaved,
}: {
  projectId: string;
  onSaved?: () => void;
}) {
  const profileQuery = useQuery(projectProfileQueryOptions(projectId));
  return (
    <QueryState
      query={profileQuery}
      errorFallback="Could not load the company profile."
    >
      {(profile) => (
        <ProfileFormFields
          projectId={projectId}
          profile={profile}
          onSaved={onSaved}
        />
      )}
    </QueryState>
  );
}

function ProfileFormFields({
  projectId,
  profile,
  onSaved,
}: {
  projectId: string;
  profile: ProjectProfile;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();

  const saveMutation = useMutation({
    mutationFn: (input: ReturnType<typeof toInput>) =>
      updateProjectProfile({ data: { projectId, ...input } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: projectProfileQueryOptions(projectId).queryKey,
      });
      toast.success("Company profile saved");
      onSaved?.();
    },
    onError: (error) => {
      toast.error(
        getStandardErrorMessage(error, "Could not save the company profile."),
      );
    },
  });

  const form = useAppForm({
    defaultValues: toValues(profile),
    validationLogic: revalidateLogic(),
    validators: { onDynamic: validateValues },
    onSubmit: async ({ value }) => {
      await saveMutation.mutateAsync(toInput(value));
    },
  });

  return (
    <form.AppForm>
      <form.Form className="space-y-3">
        <form.AppField name="legalName">
          {(field) => (
            <field.TextField
              label="Legal name"
              placeholder="Example Ltd"
              autoComplete="organization"
            />
          )}
        </form.AppField>
        <form.AppField name="street">
          {(field) => (
            <field.TextField
              label="Street address"
              autoComplete="street-address"
              description="Add an address to publish LocalBusiness markup instead of Organization."
            />
          )}
        </form.AppField>
        <div className="grid gap-3 sm:grid-cols-2">
          <form.AppField name="locality">
            {(field) => <field.TextField label="City" />}
          </form.AppField>
          <form.AppField name="region">
            {(field) => <field.TextField label="State or region" />}
          </form.AppField>
          <form.AppField name="postalCode">
            {(field) => <field.TextField label="Postal code" />}
          </form.AppField>
          <form.AppField name="countryCode">
            {(field) => (
              <field.TextField
                label="Country code"
                placeholder="US"
                maxLength={2}
              />
            )}
          </form.AppField>
          <form.AppField name="phone">
            {(field) => <field.TextField label="Phone" type="tel" />}
          </form.AppField>
          <form.AppField name="email">
            {(field) => <field.TextField label="Email" type="email" />}
          </form.AppField>
        </div>
        <form.AppField name="logoUrl">
          {(field) => (
            <field.TextField
              label="Logo URL"
              placeholder="https://example.com/logo.png"
            />
          )}
        </form.AppField>
        <form.AppField name="foundingDate">
          {(field) => (
            <field.TextField
              label="Founding date"
              placeholder="2015 or 2015-06-01"
            />
          )}
        </form.AppField>
        <form.AppField name="sameAs">
          {(field) => (
            <field.TextareaField
              label="Profile links"
              description="One URL per line: social profiles, Wikipedia, Crunchbase."
              placeholder={"https://www.linkedin.com/company/example"}
              className="min-h-20 font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.SubmitButton>Save profile</form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
