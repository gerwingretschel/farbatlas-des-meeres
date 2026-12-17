(() => {
  'use strict';
  const MAX_EXIF_SCAN_BYTES=256*1024;

  function dateFromExif(value){
    const match=/^(\d{4}):(\d{2}):(\d{2}) \d{2}:\d{2}:\d{2}$/.exec(value);
    if(!match)return '';
    const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
    const leap=year%4===0&&(year%100!==0||year%400===0);
    const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
    if(month<1||month>12||day<1||day>days[month-1])return '';
    return `${match[1]}-${match[2]}-${match[3]}`;
  }

  async function exifCaptureDate(file){
    const view=new DataView(await file.slice(0,MAX_EXIF_SCAN_BYTES).arrayBuffer());
    if(view.byteLength<4||view.getUint16(0,false)!==0xffd8)return '';
    let offset=2;
    while(offset+1<view.byteLength){
      if(view.getUint8(offset)!==0xff)break;
      while(offset<view.byteLength&&view.getUint8(offset)===0xff)offset++;
      if(offset>=view.byteLength)break;
      const marker=view.getUint8(offset++);
      if(marker===0xda||marker===0xd9)break;
      if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(offset+2>view.byteLength)break;
      const segmentLength=view.getUint16(offset,false);
      if(segmentLength<2)break;
      const segmentEnd=offset+segmentLength;
      if(segmentEnd>view.byteLength)break;
      const payload=offset+2;
      if(marker===0xe1&&segmentLength>=8
        &&view.getUint8(payload)===0x45&&view.getUint8(payload+1)===0x78
        &&view.getUint8(payload+2)===0x69&&view.getUint8(payload+3)===0x66
        &&view.getUint8(payload+4)===0&&view.getUint8(payload+5)===0){
        const tiff=payload+6;
        if(tiff+8<=segmentEnd){
          const order=view.getUint8(tiff),littleEndian=order===0x49&&view.getUint8(tiff+1)===0x49;
          const bigEndian=order===0x4d&&view.getUint8(tiff+1)===0x4d;
          if((littleEndian||bigEndian)&&view.getUint16(tiff+2,littleEndian)===42){
            const readEntry=(ifdOffset,tag)=>{
              const ifd=tiff+ifdOffset;
              if(ifdOffset<8||ifd+2>segmentEnd)return null;
              const count=view.getUint16(ifd,littleEndian);
              const available=Math.floor((segmentEnd-ifd-2)/12);
              if(count>available)return null;
              for(let index=0;index<count;index++){
                const position=ifd+2+index*12;
                if(view.getUint16(position,littleEndian)===tag){
                  return{position,type:view.getUint16(position+2,littleEndian),count:view.getUint32(position+4,littleEndian)};
                }
              }
              return null;
            };
            const readLong=(ifdOffset,tag)=>{
              const entry=readEntry(ifdOffset,tag);
              if(!entry||entry.type!==4||entry.count!==1)return null;
              return view.getUint32(entry.position+8,littleEndian);
            };
            const readAscii=(ifdOffset,tag)=>{
              const entry=readEntry(ifdOffset,tag);
              if(!entry||entry.type!==2||entry.count<1||entry.count>64)return '';
              const valueOffset=entry.count<=4?entry.position+8:tiff+view.getUint32(entry.position+8,littleEndian);
              if(valueOffset<tiff||valueOffset+entry.count>segmentEnd)return '';
              let value='';
              for(let index=0;index<entry.count;index++){
                const char=view.getUint8(valueOffset+index);
                if(!char)break;
                value+=String.fromCharCode(char);
              }
              return value;
            };
            const exifIfd=readLong(8,0x8769);
            if(exifIfd!==null){
              const date=dateFromExif(readAscii(exifIfd,0x9003));
              if(date)return date;
            }
          }
        }
      }
      offset=segmentEnd;
    }
    return '';
  }

  async function readCaptureDate(file){
    const exifDate=await exifCaptureDate(file);
    if(exifDate)return exifDate;
    const modified=Number(file?.lastModified);
    const modifiedDate=new Date(modified);
    return Number.isFinite(modified)&&modified>0&&!Number.isNaN(modifiedDate.getTime())
      ?modifiedDate.toISOString().slice(0,10)
      :'';
  }

  window.FarbatlasPhotoMetadata=Object.freeze({readCaptureDate});
})();
