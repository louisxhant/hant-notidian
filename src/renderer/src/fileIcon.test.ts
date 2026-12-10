import { describe, it, expect } from 'vitest'
import { fileType } from './fileIcon'

describe('file icons in the sidebar', () => {
  it('groups a file by its extension and labels it with the extension', () => {
    expect(fileType('見積書_v.0.1_full.xlsx')).toEqual({ group: 'sheet', label: 'XLSX' })
    expect(fileType('a.CSV')).toEqual({ group: 'sheet', label: 'CSV' })
    expect(fileType('Báo cáo.docx').group).toBe('doc')
    expect(fileType('slide.pptx').group).toBe('slide')
    expect(fileType('x.pdf')).toEqual({ group: 'pdf', label: 'PDF' })
    expect(fileType('ảnh.JPEG').group).toBe('image')
    expect(fileType('a.tar.gz')).toEqual({ group: 'archive', label: 'GZ' })
    expect(fileType('notes.txt').group).toBe('text')
    expect(fileType('setup.exe')).toEqual({ group: 'other', label: 'EXE' })
    expect(fileType('README')).toEqual({ group: 'other', label: '' })
    expect(fileType('.env')).toEqual({ group: 'other', label: '' })
    expect(fileType('a.verylongext').label).toBe('VERY')
  })
})
