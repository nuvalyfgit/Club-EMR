// Simple, consistent table for list screens. Server-component friendly.
// Columns with a `sortValue` get a clickable header (BP-21); every table says
// what an empty list means (`empty` is required).
import { cn } from "@/lib/utils";
import { SortableTable } from "./sortable-table";

export type Column<T> = {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  className?: string;
  /** Hide on small screens. */
  hideOnMobile?: boolean;
  align?: "left" | "right";
  /** The value this column sorts by (a number or text); the header becomes clickable. */
  sortValue?: (row: T) => string | number | Date | null | undefined;
};

const headClass = "px-6 py-3 text-xs font-medium text-zinc-500 first:pl-6 lg:first:pl-8 last:pr-6 lg:last:pr-8";
const cellClass = "px-6 py-3.5 align-middle text-zinc-700 first:pl-6 lg:first:pl-8 last:pr-6 lg:last:pr-8 dark:text-zinc-300";

function plain(v: string | number | Date | null | undefined): string | number | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return v.getTime();
  return v;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** What to show when there are no rows (required: say what the empty list means). */
  empty: React.ReactNode;
}) {
  if (rows.length === 0) return <div className="p-6 lg:p-8">{empty}</div>;

  if (columns.some((c) => c.sortValue)) {
    return (
      <SortableTable
        heads={columns.map((c) => ({ key: c.key, header: c.header, sortable: Boolean(c.sortValue), className: cn(headClass, c.hideOnMobile && "hidden md:table-cell", c.align === "right" && "text-right") }))}
        rows={rows.map((row) => ({
          key: rowKey(row),
          cells: columns.map((c) => ({ node: c.cell(row), className: cn(cellClass, c.hideOnMobile && "hidden md:table-cell", c.align === "right" && "text-right tabular-nums", c.className) })),
          values: columns.map((c) => (c.sortValue ? plain(c.sortValue(row)) : null)),
        }))}
      />
    );
  }

  return (
    // Use inside <Panel flush> so rows run edge to edge.
    <div className="overflow-x-auto">
      <table className="w-full min-w-full text-left text-sm">
        <thead>
          <tr className="border-b border-zinc-100 dark:border-zinc-800">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  headClass,
                  column.hideOnMobile && "hidden md:table-cell",
                  column.align === "right" && "text-right",
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map((row) => (
            <tr key={rowKey(row)} className="transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(
                    cellClass,
                    column.hideOnMobile && "hidden md:table-cell",
                    column.align === "right" && "text-right tabular-nums",
                    column.className,
                  )}
                >
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
