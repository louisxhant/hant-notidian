import type { SyncEvent } from '../../main/syncwatch'

export interface Notice { text: string; action?: 'conflicts' | 'settings' | 'reload'; path?: string; warn?: boolean }

const n = (count: number, one: string) => `${count} ${one}`

/**
 * The message for a sync event. `openPage` is the page being edited and `unsaved` tells whether it
 * has edits not written yet; events about other pages need no message (the page list just refreshes).
 */
export function describeSync(e: SyncEvent, openPage: string | null, unsaved: boolean): Notice | null {
  switch (e.kind) {
    case 'conflicts':
      return { text: `OneDrive vừa tạo ${n(e.added, 'bản xung đột')} (tổng ${e.total}). Không có gì bị mất, bạn chọn bản giữ lại.`, action: 'conflicts', warn: true }
    case 'conflicts-cleared':
      return { text: 'Đã hết xung đột đồng bộ.' }
    case 'cloud-only':
      return { text: `${n(e.files.length, 'tệp')} chỉ còn trên đám mây (Files On-Demand): tìm kiếm không đọc được cho đến khi tải về máy.`, action: 'settings', warn: true }
    case 'downloaded':
      return { text: `${n(e.files.length, 'tệp')} đã được tải về máy.` }
    case 'long-path':
      return { text: `${n(e.paths.length, 'đường dẫn')} quá dài, Windows giới hạn 260 ký tự nên OneDrive có thể không đồng bộ.`, action: 'settings', warn: true }
    case 'page-changed':
      if (e.path !== openPage) return null
      return unsaved
        ? { text: `“${e.path}” vừa được máy khác sửa, trong khi bạn có chỗ chưa lưu. Lưu sẽ ghi đè bản kia (bản cũ vẫn nằm trong lịch sử phiên bản).`, warn: true }
        : { text: `“${e.path}” vừa được cập nhật từ máy khác.`, action: 'reload', path: e.path }
  }
}
