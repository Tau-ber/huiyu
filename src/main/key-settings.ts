import { actions, type Action } from '../device'
import type { Profile } from '../shared/api'

// Older clients reject the entire nine-key mapping on a single unknown action.
// Leave the corresponding slots unassigned on disk so a downgrade can never
// silently restore e.g. Continue to a shortcut the user repurposed.
function compatible(action: Action) {
  return action === 'phrases' || action === 'resume' ? 'none' : action
}

// Keep the v0.14–23 representation readable, including its list shortcuts.
// Only the new slots are empty there. A newer layer may only fill those
// exact blanks, never change a supported action or turn one into Continue.
export function withoutMail(action: Action) {
  return action === 'inbox' ? 'none' : action
}

function valid(value: unknown): value is Action[] {
  return Array.isArray(value) && value.length === 9 && value.every((a) => actions.includes(a))
}

export function matchesMail(value: unknown, visible: Action[]): value is Action[] {
  return valid(value) && value.includes('inbox') && value.every((a, i) => withoutMail(a) === visible[i])
}

export function saveProfile(profile: Profile) {
  const full = profile.mapping
  const listed = full.map(withoutMail)
  return JSON.stringify({
    ...profile,
    mapping: listed.map(compatible),
    listBindings: listed.some((key) => compatible(key) !== key) ? listed : undefined,
    mailBindings: full.includes('inbox') ? full : undefined,
  })
}

export function loadProfile(data: string): Profile {
  const { listBindings, mailBindings, ...profile } = JSON.parse(data)
  if (profile.dial !== 'room' && profile.dial !== 'person') profile.dial = 'person'
  const keys = profile.mapping
  // A profile written by an older client may preserve the extra field after
  // editing its own mapping. The user's latest visible mapping takes priority.
  if (!valid(keys) || keys.includes('inbox')) profile.mapping = Array(9).fill('none')
  else {
    if (
      valid(listBindings) &&
      !listBindings.includes('inbox') &&
      listBindings.every((a, i) => compatible(a) === keys[i])
    )
      profile.mapping = listBindings
    if (matchesMail(mailBindings, profile.mapping)) profile.mapping = mailBindings
  }
  return { shortcut: false, reviewAll: false, ...profile }
}
