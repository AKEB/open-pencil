export const cardStyles = `          .record-cards table,
          .record-cards tbody {
            display: block;
            width: 100%;
          }
          .record-cards tbody tr:not([hidden]) {
            display: grid;
            gap: 4px;
            margin: 8px;
            padding: 10px;
            border: 1px solid #cbd5e1;
            border-radius: 10px;
            cursor: pointer;
          }
          .record-cards td {
            border: none;
            overflow-wrap: anywhere;
          }
          .record-cards td:first-child {
            font-weight: bold;
          }
          .record-cards td::before {
            content: attr(data-title);
            color: #475569;
            margin-inline-end: 8px;
          }
          .record-cards thead {
            display: none;
          }
          .record-cards tr[aria-selected='true'] {
            background: #dbeafe;
          }
`
