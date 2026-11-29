const hex16=value=>value.toString(16).padStart(4,'0').toUpperCase();

function unicodeMap(glyphs) {
  const mappings=[];
  for (const [char,code] of glyphs) {
    let utf16='';
    for (let i=0;i<char.length;i++) utf16+=hex16(char.charCodeAt(i));
    mappings.push('<'+hex16(code)+'> <'+utf16+'>');
  }
  const blocks=[];
  for (let i=0;i<mappings.length;i+=100) {
    const block=mappings.slice(i,i+100);
    blocks.push(block.length+' beginbfchar',...block,'endbfchar');
  }
  return new TextEncoder().encode([
    '/CIDInit /ProcSet findresource begin','12 dict begin','begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /ReadingUnicode def','/CMapType 2 def',
    '1 begincodespacerange','<0000> <FFFF>','endcodespacerange',
    ...blocks,'endcmap','CMapName currentdict /CMap defineresource pop','end','end'
  ].join('\n'));
}

export async function createReadingPdf(title) {
  const {kikuPdfLibrary}=await import('./kiku-workflow.mjs');
  const {
    PDFDocument,PDFName,PDFString,PDFHexString,TextRenderingMode,
    pushGraphicsState,popGraphicsState,beginText,endText,setFontAndSize,setTextRenderingMode,
    setTextMatrix,showText
  }=kikuPdfLibrary();
  const pdf=await PDFDocument.create();
  pdf.setTitle(title);
  const context=pdf.context;
  const face='HeiseiKakuGo-W5';
  const descriptor=context.register(context.obj({
    Type:'FontDescriptor',FontName:face,Flags:4,FontBBox:[0,-200,1000,900],
    ItalicAngle:0,Ascent:880,Descent:-120,CapHeight:700,StemV:80
  }));
  const descendant=context.register(context.obj({
    Type:'Font',Subtype:'CIDFontType0',BaseFont:face,DW:1000,FontDescriptor:descriptor,
    CIDSystemInfo:{Registry:PDFString.of('Adobe'),Ordering:PDFString.of('Japan1'),Supplement:5}
  }));
  // The paper image supplies all visible glyphs. This font resource is used
  // only in invisible text mode, with an explicit ToUnicode map for search.
  const toUnicode=context.nextRef();
  const font=context.register(context.obj({
    Type:'Font',Subtype:'Type0',BaseFont:face,Encoding:'Identity-H',
    DescendantFonts:[descendant],ToUnicode:toUnicode
  }));
  const alias=PDFName.of('YomiText');
  const glyphs=new Map();

  return {
    async addPage({image,width,height,lines}) {
      const page=pdf.addPage([width,height]);
      const sheet=await pdf.embedPng(new Uint8Array(image));
      page.drawImage(sheet,{x:0,y:0,width,height});
      await sheet.embed();
      if (lines.length) page.node.setFontDictionary(alias,font);
      for (const line of lines) {
        const chars=Array.from(line.text.replace(/[\u0000-\u001f\u007f]/g,' ').trim());
        if (!chars.length) continue;
        const encoded=chars.map(char=>{
          if (!glyphs.has(char)) {
            if (glyphs.size===0xffff) throw new Error('PDFの検索用文字が多すぎます。');
            glyphs.set(char,glyphs.size+1);
          }
          return hex16(glyphs.get(char));
        }).join('');
        const vertical=line.vertical ?? line.height>line.width*1.5;
        const size=Math.max(1,vertical ? line.width : line.height);
        const advance=Math.max(.001,(vertical ? line.height : line.width)/(size*chars.length));
        const matrix=vertical
          ? setTextMatrix(0,-advance,1,0,line.x,height-line.y)
          : setTextMatrix(advance,0,0,1,line.x,height-line.y-size*.85);
        page.pushOperators(pushGraphicsState(),beginText(),setFontAndSize(alias,size),
          setTextRenderingMode(TextRenderingMode.Invisible),matrix,showText(PDFHexString.of(encoded)),
          endText(),popGraphicsState());
      }
    },
    async save(metadata) {
      context.assign(toUnicode,context.flateStream(unicodeMap(glyphs)));
      if (metadata) {
        await pdf.attach(metadata,'pitatto-reader-session.json',{
          mimeType:'application/json',description:'読み上げの再編集用データ'
        });
      }
      return pdf.save();
    }
  };
}
