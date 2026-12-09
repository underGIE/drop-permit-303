import {renderMidiParts} from './desk-midi.js';

const crcTable=Uint32Array.from({length:256},(_,index)=>{
  let v=index;
  for(let bit=0;bit<8;bit++)v=(v>>>1)^((v&1)?0xedb88320:0);
  return v>>>0;
});

function crc32(bytes) {
  let crc=0xffffffff;
  for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];
  return (crc^0xffffffff)>>>0;
}

// MIDI files are already compact. The ZIP "store" method needs no codec or worker.
export async function renderMidiZip(take) {
  const files=renderMidiParts(take);
  const locals=[],directory=[];
  let offset=0,directorySize=0;
  for(const {name,blob} of files) {
    const filename=new TextEncoder().encode(name);
    const data=new Uint8Array(await blob.arrayBuffer());
    const crc=crc32(data);
    const local=new DataView(new ArrayBuffer(30));
    local.setUint32(0,0x04034b50,true);
    local.setUint16(4,20,true);
    local.setUint16(12,0x21,true);  // Jan 1, 1980 (minimum DOS date).
    local.setUint32(14,crc,true);
    local.setUint32(18,data.length,true);
    local.setUint32(22,data.length,true);
    local.setUint16(26,filename.length,true);
    locals.push(local,filename,data);

    const central=new DataView(new ArrayBuffer(46));
    central.setUint32(0,0x02014b50,true);
    central.setUint16(4,20,true);
    central.setUint16(6,20,true);
    central.setUint16(14,0x21,true);
    central.setUint32(16,crc,true);
    central.setUint32(20,data.length,true);
    central.setUint32(24,data.length,true);
    central.setUint16(28,filename.length,true);
    central.setUint32(42,offset,true);
    directory.push(central,filename);
    directorySize+=46+filename.length;
    offset+=30+filename.length+data.length;
  }
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,files.length,true);
  end.setUint16(10,files.length,true);
  end.setUint32(12,directorySize,true);
  end.setUint32(16,offset,true);
  return new Blob([...locals,...directory,end],{type:'application/zip'});
}
