import { describe, it, expect } from 'vitest'
import { withMentions, mentionHits } from './CommentsPanel'

describe('mentions in the panel', () => {
  it('splits text into plain parts and names', () => {
    expect(withMentions('nhờ @Hà xem, cc @Bình-An.')).toEqual(['nhờ ', { name: 'Hà' }, ' xem, cc ', { name: 'Bình-An' }, '.'])
    expect(withMentions('không có')).toEqual(['không có'])
  })
  it('suggests names after an @, ignoring accents and case', () => {
    expect(mentionHits('nhờ @ha', ['Hà', 'Hải', 'An'])?.hits).toEqual(['Hà', 'Hải'])
    expect(mentionHits('nhờ @', ['Hà', 'An'])?.hits).toEqual(['Hà', 'An'])
    expect(mentionHits('mail a@b', ['b'])).toBeNull()
    expect(mentionHits('xong rồi', ['An'])).toBeNull()
  })
})
