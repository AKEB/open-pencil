import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { checkCopy } from './check-cloud.mjs'
await checkCopy({ initCodec, parseFigFile, exportFigFile })
