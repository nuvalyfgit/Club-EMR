"use client";

// The interactive half of DataTable (BP-21): cells are rendered on the server
// and arrive here as ready-made nodes, with a plain value per sortable column.
// Clicking a header sorts the rows shown (this page of a paged list).
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type SortableHead = { key: string; header: React.ReactNode; className: string; sortable: boolean };
export type SortableRow = { key: string; cells: { node: React.ReactNode; className: string }[]; values: (string | number | null)[] };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function SortableTable({ heads, rows }: { heads: SortableHead[]; rows: SortableRow[] }) {
  const [sort, setSort] = useState<{ index: number; dir: 1 | -1 } | null>(null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const { index, dir } = sort;
    return [...rows].sort((a, b) => {
      const x = a.values[index];
      const y = b.values[index];
      // Empty values go last whichever way the column is sorted.
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
      return c * dir;
    });
  }, [rows, sort]);

  function toggle(index: number) {
    setSort((s) => (s?.index !== index ? { index, dir: 1 } : s.dir === 1 ? { index, dir: -1 } : null));
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-full text-left text-sm">
        <thead>
          <tr className="border-b border-zinc-100 dark:border-zinc-800">
            {heads.map((head, index) => {
              const active = sort?.index === index;
              const Icon = !active ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
              return (
                <th key={head.key} scope="col" aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : head.sortable ? "none" : undefined} className={head.className}>
                  {head.sortable ? (
                    <button type="button" onClick={() => toggle(index)} className={cn("-mx-1 inline-flex items-center gap-1 rounded px-1 uppercase tracking-wider hover:text-zinc-900 dark:hover:text-white", active && "text-zinc-900 dark:text-white")}>
                      {head.header}
                      <Icon className={cn("h-3 w-3", !active && "opacity-40")} aria-hidden />
                    </button>
                  ) : (
                    head.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {sorted.map((row) => (
            <tr key={row.key} className="transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
              {row.cells.map((cell, i) => (
                <td key={heads[i].key} className={cell.className}>
                  {cell.node}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
