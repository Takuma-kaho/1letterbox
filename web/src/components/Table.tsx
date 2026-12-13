// Shared shadowless 1px-bordered table primitive.
// See docs/04_design/01_external/11_ui_design.md「2-1. カラーパレット」「5-1. 共通部品一覧」
import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Table.module.css";

export type TableColumn = {
  key: string;
  label: string;
  align?: "left" | "right";
};

export type TableProps<Row> = {
  columns: readonly TableColumn[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  renderCell: (row: Row, columnKey: string) => ReactNode;
  onRowClick?: (row: Row) => void;
  className?: string;
};

export function Table<Row>({
  columns,
  rows,
  rowKey,
  renderCell,
  onRowClick,
  className,
}: TableProps<Row>) {
  return (
    <div className={cx(styles.wrap, className)}>
      <table className={styles.table}>
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={cx(
                  styles.headCell,
                  col.align === "right" && styles.right,
                )}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={
                onRowClick === undefined ? undefined : () => onRowClick(row)
              }
              className={cx(
                styles.row,
                onRowClick !== undefined && styles.clickable,
              )}
            >
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={cx(
                    styles.cell,
                    col.align === "right" && styles.right,
                  )}
                >
                  {renderCell(row, col.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
