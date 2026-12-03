import { type ColumnDef } from "@tanstack/react-table";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { SortableHeader } from "@/client/components/table/SortableHeader";
import { Button } from "@/client/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { formatDay } from "@/client/features/growth-actions/labels";
import type { getCitedPages } from "@/serverFunctions/growthActions";
import {
  CITED_PAGE_CHECK_STATUSES,
  type CitedPageCheckStatus,
  type CitedPageClass,
} from "@/types/schemas/growthActions";

type CitedPageRow = Awaited<ReturnType<typeof getCitedPages>>["pages"][number];

// Other and unknown share one label; choosing it stores "other".
export type ClassChoice = "listicle" | "directory" | "other";
export const CLASS_OPTIONS: { value: ClassChoice; label: string }[] = [
  { value: "listicle", label: "Listicle" },
  { value: "directory", label: "Directory" },
  { value: "other", label: "Other or unknown" },
];
export const classChoice = (pageClass: CitedPageClass): ClassChoice =>
  pageClass === "unknown" ? "other" : pageClass;

export const CHECK_LABELS: Record<CitedPageCheckStatus, string> = {
  unchecked: "Not checked",
  checked: "Checked",
  unreadable: "Could not be checked",
};
export const CHECK_OPTIONS = CITED_PAGE_CHECK_STATUSES.map((value) => ({
  value,
  label: CHECK_LABELS[value],
}));

export type BrandChoice = "present" | "missing";
export const BRAND_OPTIONS: { value: BrandChoice; label: string }[] = [
  { value: "present", label: "Brand present" },
  { value: "missing", label: "Brand missing" },
];

// Missing and unchecked sort below present and missing.
const brandRank = (row: CitedPageRow) =>
  row.brandPresent === null ? -1 : row.brandPresent ? 1 : 0;

export function brandLabel(row: CitedPageRow) {
  if (row.checkStatus !== "checked") return "-";
  return row.brandPresent ? "Present" : "Missing";
}

export function citedPageColumns({
  checkDisabled,
  onCheck,
  onClassChange,
}: {
  checkDisabled: boolean;
  onCheck: (id: string) => void;
  onClassChange: (id: string, next: ClassChoice) => void;
}): ColumnDef<CitedPageRow>[] {
  return [
    {
      accessorKey: "url",
      header: ({ column }) => <SortableHeader column={column} label="Page" />,
      cell: ({ row }) => (
        <div className="min-w-0 max-w-96" data-ph-mask>
          <SafeExternalLink
            url={row.original.url}
            label={row.original.title ?? row.original.url}
            className="inline-flex max-w-full items-center gap-1 truncate hover:underline"
          />
          <p className="truncate text-xs text-muted-foreground">
            {row.original.domain}
          </p>
        </div>
      ),
    },
    {
      id: "class",
      accessorFn: (row) => classChoice(row.class),
      header: ({ column }) => <SortableHeader column={column} label="Class" />,
      cell: ({ row }) => (
        <Select
          items={CLASS_OPTIONS}
          value={classChoice(row.original.class)}
          onValueChange={(next) => {
            const item = CLASS_OPTIONS.find((option) => option.value === next);
            if (item && item.value !== classChoice(row.original.class)) {
              onClassChange(row.original.id, item.value);
            }
          }}
        >
          <SelectTrigger size="sm" aria-label="Page class">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLASS_OPTIONS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ),
    },
    {
      accessorKey: "checkStatus",
      header: ({ column }) => <SortableHeader column={column} label="Check" />,
      cell: ({ row }) => (
        <div>
          <span>{CHECK_LABELS[row.original.checkStatus]}</span>
          {row.original.checkStatus === "unreadable" &&
          row.original.checkError ? (
            <p className="text-xs text-muted-foreground">
              {row.original.checkError}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "brand",
      accessorFn: brandRank,
      header: ({ column }) => <SortableHeader column={column} label="Brand" />,
      cell: ({ row }) => brandLabel(row.original),
    },
    {
      id: "competitors",
      accessorFn: (row) => row.competitors.length,
      header: "Competitors",
      cell: ({ row }) =>
        row.original.competitors.length ? (
          <span data-ph-mask>
            {row.original.competitors.map((c) => c.name).join(", ")}
          </span>
        ) : (
          "-"
        ),
    },
    {
      accessorKey: "answers",
      header: ({ column }) => (
        <SortableHeader column={column} label="Answers" />
      ),
      cell: ({ row }) => (
        <span className="tabular-nums">{row.original.answers}</span>
      ),
    },
    {
      id: "checkedAt",
      accessorFn: (row) => row.checkedAt ?? "",
      header: ({ column }) => (
        <SortableHeader column={column} label="Checked on" />
      ),
      cell: ({ row }) =>
        row.original.checkedAt ? formatDay(row.original.checkedAt) : "-",
    },
    {
      id: "actions",
      enableSorting: false,
      header: () => null,
      cell: ({ row }) => (
        <Button
          size="xs"
          variant="outline"
          disabled={checkDisabled}
          onClick={() => onCheck(row.original.id)}
        >
          Check
        </Button>
      ),
    },
  ];
}
