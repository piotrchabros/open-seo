import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { z } from "zod";
import { saveContentSeo } from "@/serverFunctions/content";
import type { saveContentSeoSchema } from "@/types/schemas/content";
import { contentItemQueryOptions, contentQueryKey } from "../queries";

type SaveSeoInput = Omit<
  z.input<typeof saveContentSeoSchema>,
  "projectId" | "itemId"
>;

export function useSaveSeo(projectId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveSeoInput) =>
      saveContentSeo({ data: { projectId, itemId, ...input } }),
    onSuccess: (seo) => {
      queryClient.setQueryData(
        contentItemQueryOptions(projectId, itemId).queryKey,
        (old) => old && { ...old, seo },
      );
      void queryClient.invalidateQueries({
        queryKey: contentQueryKey(projectId),
      });
      toast.success("SEO settings saved.");
    },
  });
}
