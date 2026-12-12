import { useEffect, useId, useState } from 'react'
import { choicePresentation } from '../field-selection.ts'
import css from './app-cards.module.css'

interface SmartChoiceProps {
  label: string
  options: readonly string[]
  selected: string
  onChange: (value: string) => void
  disabled: boolean
  placeholder?: string
  id?: string
  invalid?: boolean
  describedBy?: string
  picker?: boolean
  title?: string
}

/** A search is local UI state. It never edits a form field or selects the
 * first match. Only a native choice event commits an exact option ID. */
export function SmartChoice({
  label, options, selected, onChange, disabled, placeholder, id, invalid,
  describedBy, picker = false, title,
}: SmartChoiceProps) {
  const generated = useId()
  const name = id ?? generated
  const mode = choicePresentation(options)
  const [query, setQuery] = useState('')
  const search = mode === 'search'
  useEffect(() => { if (!search || disabled) setQuery('') }, [search, disabled])

  const selection = options.includes(selected) ? selected : ''
  const aria = {'aria-invalid': invalid, 'aria-describedby': describedBy}
  if (!picker && mode === 'inline') {
    return <fieldset className={css.column} disabled={disabled} {...aria}>
      <legend>{label}</legend>
      {options.map(option => <label key={option} className={css.choice}>
        <input data-mgmt-field="" type="radio" name={name} value={option}
          checked={selection === option} onChange={() => { if (!disabled) onChange(option) }} />
        <span>{option}</span>
      </label>)}
    </fieldset>
  }

  const needle = search ? query.trim().toLowerCase() : ''
  const matches = needle ? options.filter(option => option.toLowerCase().includes(needle)) : options
  const visible = selection && !matches.includes(selection) ? [selection, ...matches] : matches
  const empty = !!needle && !matches.length
  const prompt = placeholder ?? '请选择'
  const select = <select data-mgmt-field="" id={name} aria-label={label} {...aria}
    title={title || selection || prompt} value={selection} disabled={disabled || !options.length}
    onChange={event => {
      const next = event.currentTarget.value
      if (disabled || (!visible.includes(next) && !(picker && next === ''))) return
      setQuery('')
      onChange(next)
    }}>
    {(!selection || picker) && <option value="" disabled={!picker}>{prompt}</option>}
    {visible.map(option => <option key={option} value={option}>{option}</option>)}
  </select>
  if (picker && !search) return select
  return <div className={css.field} data-choice={mode}>
    {!picker && <label htmlFor={name}>{label}</label>}
    {search && <input data-mgmt-field="" type="search" autoComplete="off"
      aria-label={'筛选' + label} aria-controls={name} placeholder="筛选选项" disabled={disabled}
      value={query} onChange={event => setQuery(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          setQuery('')
        }
      }} />}
    {select}
    {empty && <span role="status" className={css.secondary}>无匹配选项</span>}
  </div>
}
