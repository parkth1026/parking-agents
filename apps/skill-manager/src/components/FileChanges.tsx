import type { FileChange } from "~/types";

export function FileChanges({ changes }: { changes?: FileChange[] }) {
  return changes?.map(item => (
    <div key={item.name} className="w-full break-all text-xs">
      {item.removed.length > 0 && (
        <p className="text-red-800 font-medium">{item.name} · 将删除 {item.removed.join("、")}</p>
      )}
      {item.preserved.length > 0 && <p>{item.name} · 保留 {item.preserved.join("、")}</p>}
      {item.modified.length + item.added.length > 0 && (
        <details>
          <summary className="cursor-pointer">{item.name} · 新增 {item.added.length} · 修改 {item.modified.length}</summary>
          {item.added.length > 0 && <p>新增 {item.added.join("、")}</p>}
          {item.modified.length > 0 && <p>修改 {item.modified.join("、")}</p>}
        </details>
      )}
    </div>
  ));
}
