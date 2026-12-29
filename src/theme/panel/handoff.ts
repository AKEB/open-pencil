// Native controls also occur in nested rule branches and dynamically loaded tools.
const handoffPanelTheme = {
  slots: {
    root: [
      'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto text-2xs text-surface [overflow-wrap:anywhere]',
      '[&_:is(div,fieldset,details,label,select,input,textarea)]:min-w-0 [&_:is(input,select,textarea,button)]:max-w-full',
      '[&_summary]:cursor-pointer [&_summary]:py-1.5 [&_summary]:font-medium [&_summary]:hover:text-accent [&_summary]:marker:text-muted',
      '[&_details[open]>summary]:text-accent [&_details[open]>summary]:mb-1',
      '[&_details>*+*:not(summary)]:mt-2 [&_details>button]:w-full [&_details>small]:block',
      '[&_small]:text-2xs [&_small]:text-muted [&_small]:leading-relaxed',
      '[&_label]:grid [&_label]:gap-1 [&_label]:text-muted',
      '[&_label:has(>input[type=checkbox])]:flex [&_label:has(>input[type=checkbox])]:items-start [&_label:has(>input[type=checkbox])]:gap-2 [&_label:has(>input[type=checkbox])]:text-surface',
      '[&_input]:accent-accent [&_input[type=checkbox]]:mt-0.5 [&_input[type=checkbox]]:shrink-0',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:rounded',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:border',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:border-transparent',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:bg-panel-field',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:px-1.5',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:text-surface',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file],[type=color]),select,textarea)]:hover:bg-panel-field-hover',
      '[&_:is(input,select,textarea)]:focus:border-panel-focus [&_:is(input:not([type=checkbox],[type=range],[type=color]),select,textarea)]:focus:outline-none',
      '[&_:is(input:not([type=checkbox],[type=range],[type=file]),select)]:h-6 [&_:is(input,select)]:py-0',
      '[&_select]:w-full [&_textarea]:resize-y [&_textarea]:py-1 [&_textarea]:w-full',
      '[&_button]:min-h-6 [&_button]:rounded [&_button]:px-1.5 [&_button]:py-1 [&_button]:font-medium',
      '[&_button:not(.bg-accent)]:bg-panel-field [&_button:not(.bg-accent)]:hover:bg-panel-field-hover',
      '[&_button:enabled]:cursor-pointer [&_button.bg-accent]:hover:opacity-90',
      '[&_:is(input,select,textarea,button):disabled]:opacity-60 [&_:disabled]:cursor-not-allowed'
    ],
    inspect: [
      '[&>details]:shrink-0 [&>details]:border-b [&>details]:border-border [&>details]:px-3 [&>details]:py-0',
      '[&>details>summary]:py-2 [&>details>summary]:font-semibold [&>details[open]]:pb-3',
      '[&>details>summary]:focus-visible:outline-panel-focus [&_pre]:rounded [&_pre]:bg-panel-field [&_pre]:p-2',
      '[&_button]:min-w-0 [&_button]:whitespace-normal [&_button:focus-visible]:outline-panel-focus',
      '[&_button[aria-pressed=true]]:text-accent [&_button[aria-pressed=true]]:bg-accent/15'
    ],
    section: 'grid shrink-0 grid-cols-1 gap-2 border-b border-border px-3 pb-3',
    title: 'flex min-h-8 items-center pt-1 font-semibold',
    tools:
      'grid shrink-0 grid-cols-1 border-b border-border px-3 pb-2 [&>details]:border-t [&>details]:border-border [&>details>summary]:py-2 [&>details>summary]:font-semibold [&>details[open]]:pb-3',
    file: 'relative block rounded bg-panel-field px-2 py-1 text-center font-medium text-surface hover:bg-panel-field-hover focus-within:ring-1 focus-within:ring-panel-focus has-disabled:opacity-60 [&_input]:absolute [&_input]:inset-0 [&_input]:size-full [&_input]:cursor-pointer [&_input]:opacity-0!'
  }
}
export default handoffPanelTheme
