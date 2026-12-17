import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source=await fs.readFile(new URL('../photo-date-utils.js',import.meta.url),'utf8');
const window={};
vm.runInNewContext(source,{window},{filename:'photo-date-utils.js'});
const readCaptureDate=window.FarbatlasPhotoMetadata.readCaptureDate;

function jpegWithExifDate(value){
  const date=Buffer.from(value+'\0','ascii');
  const tiff=new Uint8Array(44+date.length),view=new DataView(tiff.buffer);
  tiff.set([0x49,0x49]);
  view.setUint16(2,42,true);view.setUint32(4,8,true);
  view.setUint16(8,1,true);view.setUint16(10,0x8769,true);view.setUint16(12,4,true);
  view.setUint32(14,1,true);view.setUint32(18,26,true);
  view.setUint16(26,1,true);view.setUint16(28,0x9003,true);view.setUint16(30,2,true);
  view.setUint32(32,date.length,true);view.setUint32(36,44,true);tiff.set(date,44);
  const payload=new Uint8Array(6+tiff.length);payload.set([0x45,0x78,0x69,0x66,0,0]);payload.set(tiff,6);
  const segmentLength=2+payload.length,jpeg=new Uint8Array(8+payload.length);
  jpeg.set([0xff,0xd8,0xff,0xe1,segmentLength>>8,segmentLength&0xff]);jpeg.set(payload,6);jpeg.set([0xff,0xd9],6+payload.length);
  return new Blob([jpeg],{type:'image/jpeg'});
}

test('capture date prefers EXIF DateTimeOriginal over file modification time',async()=>{
  const file=jpegWithExifDate('2026:12:16 08:15:30');
  Object.defineProperty(file,'lastModified',{value:Date.UTC(2026,11,17)});
  assert.equal(await readCaptureDate(file),'2026-12-16');
});

test('capture date falls back to the source file date if EXIF is absent',async()=>{
  const file=new Blob([Uint8Array.of(0xff,0xd8,0xff,0xd9)],{type:'image/jpeg'});
  Object.defineProperty(file,'lastModified',{value:Date.UTC(2026,11,16)});
  assert.equal(await readCaptureDate(file),'2026-12-16');
  assert.equal(await readCaptureDate(new Blob([Uint8Array.of(0xff,0xd8,0xff,0xd9)])),'');
});
