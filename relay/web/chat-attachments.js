export const attachmentLimit = 25 * 1024 * 1024;
const overhead = 28;

export function attachmentUrl(room, id) {
  if (!/^[a-f0-9]{32}$/.test(room) || !/^[a-f0-9]{32}$/.test(id)) throw Error('附件编号无效');
  return '/api/rooms/' + room + '/attachments/' + id;
}

export function displayName(value) {
  return typeof value === 'string' ? value.replace(/[\\/:*?"<>|\p{C}]/gu, '_').trim().slice(0,128) || '附件' : '附件';
}

export function uploadAttachment(room,id,bytes,signal,progress) {
  return new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();
    request.open('PUT',attachmentUrl(room,id));
    request.timeout=20*60*1000;
    request.setRequestHeader('Content-Type','application/octet-stream');
    request.responseType='json';
    const cancel=()=>request.abort();
    if(signal.aborted){reject(new DOMException('已取消','AbortError'));return;}
    signal.addEventListener('abort',cancel,{once:true});
    request.onloadend=()=>signal.removeEventListener('abort',cancel);
    request.upload.onprogress=e=>{if(e.lengthComputable)progress(Math.floor(e.loaded*100/e.total));};
    request.onload=()=>request.status===201&&request.response?.attachmentId===id
      ? resolve() : reject(Error(request.response?.error||'附件上传失败，可以重试'));
    request.onerror=request.ontimeout=()=>reject(Error('附件上传中断，可以重试'));
    request.onabort=()=>reject(new DOMException('已取消','AbortError'));
    request.send(bytes);
  });
}

export function readAttachmentMetadata(text) {
  const value=JSON.parse(text);
  if(!value || typeof value.name!=='string' || !Number.isSafeInteger(value.size) || value.size<=0 || value.size>attachmentLimit)
    throw Error('附件信息无效');
  return {name:displayName(value.name),size:value.size,image:value.image===true};
}

export function previewType(bytes) {
  const p=new Uint8Array(bytes,0,Math.min(16,bytes.byteLength));
  if(p[0]===137&&p[1]===80&&p[2]===78&&p[3]===71&&p[4]===13&&p[5]===10&&p[6]===26&&p[7]===10)return 'image/png';
  if(p[0]===255&&p[1]===216&&p[2]===255)return 'image/jpeg';
  const signature=String.fromCharCode(...p);
  if(signature.startsWith('GIF87a')||signature.startsWith('GIF89a'))return 'image/gif';
  if(signature.startsWith('RIFF')&&signature.slice(8,12)==='WEBP')return 'image/webp';
  return '';
}

export async function fetchAttachment(cipher,id,expected,signal) {
  const response=await fetch(attachmentUrl(cipher.room,id),{cache:'no-store',signal});
  if(!response.ok)throw Error(response.status===404?'该附件已清理':'当前无法获取附件');
  if(Number(response.headers.get('Content-Length'))!==expected+overhead)throw Error('附件大小不匹配');
  const content=await response.arrayBuffer();
  if(content.byteLength!==expected+overhead)throw Error('附件传输不完整');
  return cipher.decryptAttachment(id,content);
}
