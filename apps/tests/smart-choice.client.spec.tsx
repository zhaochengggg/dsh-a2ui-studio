// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SmartChoice } from '../src/client/SmartChoice.tsx'
import { choicePresentation, selectField } from '../src/field-selection.ts'

afterEach(cleanup)

it('chooses by payload type, precision and reachability without changing explicitly requested fields', () => {
  const power = {type:'auto', min:150, max:300, initial:200, step:5} as const
  expect(selectField(power)).toBe('slider')
  expect(selectField({...power, type:'number'})).toBe('number')
  expect(selectField({type:'auto', initial:true})).toBe('checkbox')
  expect(selectField({type:'auto', initial:'Qwen', options:['Qwen', 'Ornith']})).toBe('choice')
  expect(selectField({type:'auto', initial:'Qwen'})).toBe('text')
  expect(selectField({type:'auto', initial:0.3, min:0, max:1, step:0.1})).toBe('slider')
  expect(selectField({type:'auto', initial:0.3, min:0, max:1, step:0.01})).toBe('number')
  expect(selectField({type:'auto', initial:1, min:0, max:50, step:0.5})).toBe('number')
  expect(selectField({type:'auto', initial:1, min:0, max:100, step:1})).toBe('slider')
  for (const patch of [{max:301}, {initial:201}, {step:0}, {max:Infinity}, {max:4096}, {min:undefined}, {step:undefined}]) {
    expect(selectField({...power, ...patch})).toBe('number')
  }
})

const options = ['Qwen3.5-9B', 'Ornith 9B', ...Array.from({length:12}, (_, i) => 'Dense-' + i)]
const props = {label:'目标模型', options, selected:'', disabled:false, picker:true}
const filter = () => screen.getByRole('searchbox', {name:'筛选目标模型'}) as HTMLInputElement
const select = () => screen.getByRole('combobox', {name:props.label}) as HTMLSelectElement
const values = () => [...select().options].map(o => o.value)

it('leaves compact sets inline, respecting long labels and the picker override', () => {
  const onChange = vi.fn()
  const short = ['均衡', '低延迟', '高吞吐']
  expect(choicePresentation(short)).toBe('inline')
  expect(choicePresentation(['专业版：智能分配多个节点', '单节点'])).toBe('select')
  expect(choicePresentation(options.slice(0, 12))).toBe('select')
  expect(choicePresentation(options.slice(0, 13))).toBe('search')
  const {rerender} = render(<SmartChoice {...props} onChange={onChange} options={short} picker={false} selected="均衡" />)
  expect(screen.getByRole('group', {name:props.label})).toBeTruthy()
  expect(screen.getByRole('radio',{name:'均衡', checked:true})).toBeTruthy()
  fireEvent.click(screen.getByRole('radio',{name:'低延迟'}))
  expect(onChange).toHaveBeenCalledExactlyOnceWith('低延迟')
  rerender(<SmartChoice {...props} onChange={onChange} options={short} />)
  expect(values()).toEqual(['', ...short])
  expect(screen.queryByRole('searchbox')).toBeNull()
})

it('searches a long list without silently changing the selection and commits the exact ID', () => {
  const onChange = vi.fn()
  render(<SmartChoice {...props} selected="Qwen3.5-9B" onChange={onChange} />)
  fireEvent.change(filter(), {target:{value:'missing'}})
  expect(screen.getByRole('status').textContent).toBe('无匹配选项')
  expect(select().value).toBe('Qwen3.5-9B')
  fireEvent.keyDown(filter(), {key:'Escape'})
  expect(filter().value).toBe('')
  expect(values()).toEqual(['', ...options])
  fireEvent.change(filter(), {target:{value:' oRnItH '}})
  expect(values()).toEqual(['', 'Qwen3.5-9B', 'Ornith 9B'])
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.change(select(), {target:{value:'Ornith 9B'}})
  expect(onChange).toHaveBeenCalledExactlyOnceWith('Ornith 9B')
  expect(filter().value).toBe('')
})

it('does not select the first result on refresh or leak a query across an unavailable state', () => {
  const onChange = vi.fn()
  const view = {...props, selected:'Ornith 9B', onChange}
  const {rerender} = render(<SmartChoice {...view} />)
  fireEvent.change(filter(), {target:{value:'Dense-2'}})
  rerender(<SmartChoice {...view} options={options.filter(v => v !== 'Ornith 9B')} />)
  expect(select().value).toBe('')
  expect(values()).toEqual(['', 'Dense-2'])
  rerender(<SmartChoice {...view} disabled />)
  expect(filter().disabled).toBe(true)
  expect(select().disabled).toBe(true)
  fireEvent.change(select(), {target:{value:'Dense-1'}})
  rerender(<SmartChoice {...view} />)
  expect(filter().value).toBe('')
  expect(onChange).not.toHaveBeenCalled()
})

it('supports a labeled ordinary dropdown without inventing a valid empty choice', () => {
  const onChange = vi.fn()
  render(<SmartChoice {...props} picker={false} options={options.slice(0, 7)} selected="missing"
    id="model" invalid describedBy="reason" onChange={onChange} />)
  const field = select()
  expect(field.value).toBe('')
  expect(field.options[0]!.disabled).toBe(true)
  expect(field.getAttribute('aria-invalid')).toBe('true')
  expect(field.getAttribute('aria-describedby')).toBe('reason')
  expect(field.labels?.[0]?.textContent).toBe(props.label)
  fireEvent.change(field, {target:{value:'Qwen3.5-9B'}})
  expect(onChange).toHaveBeenCalledExactlyOnceWith('Qwen3.5-9B')
})
