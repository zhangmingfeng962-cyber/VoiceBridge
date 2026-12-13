import base64
import concurrent.futures
import gzip
import hashlib
import json
import os
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

repo=os.environ['GITHUB_REPOSITORY']
token=os.environ['GH_TOKEN']
commit=os.environ['GITHUB_SHA']
branch='voicebridge-0.15-preview'
version='0.18.0-beta.1'
if repo!='zhangmingfeng962-cyber/VoiceBridge' or os.environ['GITHUB_REF']!='refs/heads/'+branch:
    raise SystemExit('Preview branch required')

def api(method,route,body=None):
    for attempt in range(5):
        request=urllib.request.Request('https://api.github.com/repos/'+repo+'/'+route,data=json.dumps(body).encode() if body is not None else None,method=method,headers={
            'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','Content-Type':'application/json','User-Agent':'VoiceBridge-preview'
        })
        try:
            with urllib.request.urlopen(request,timeout=120) as response:
                return json.load(response)
        except (urllib.error.URLError,TimeoutError):
            if attempt==4:
                raise
            time.sleep(2**attempt)

def digest(data):
    return hashlib.sha256(data).hexdigest()

folder=Path('artifacts/installer')
setup,=folder.glob('*Setup.exe')
package,=folder.glob('*full.nupkg')
feed=folder/'releases.win-x64-preview.json'
files={
    'VoiceBridgeSetup.exe':setup,package.name:package,feed.name:feed,'build-manifest.json':folder/'build-manifest.json',
    'VoiceBridge-v'+version+'-source.zip':Path('artifacts/source/VoiceBridge-v'+version+'-source.zip')
}
metadata={name:{'bytes':file.stat().st_size,'sha256':digest(file.read_bytes())} for name,file in files.items()}
archive=Path('artifacts/preview-transfer.tar.gz')
with archive.open('wb') as output,gzip.GzipFile(fileobj=output,mode='wb',mtime=0,compresslevel=2) as compressed,tarfile.open(fileobj=compressed,mode='w|',format=tarfile.USTAR_FORMAT) as tar:
    for name,file in files.items():
        info=tarfile.TarInfo(name)
        info.size=file.stat().st_size
        info.mode=0o644
        with file.open('rb') as source:
            tar.addfile(info,source)
packed=archive.read_bytes()
chunk_size=12*1024*1024

def upload(piece):
    blob=api('POST','git/blobs',{'encoding':'base64','content':base64.b64encode(piece).decode()})
    return {'blob':blob['sha'],'bytes':len(piece),'sha256':digest(piece)}

with concurrent.futures.ThreadPoolExecutor(max_workers=3) as workers:
    chunks=list(workers.map(upload,(packed[n:n+chunk_size] for n in range(0,len(packed),chunk_size))))
relay=upload(base64.b64decode(Path('artifacts/offline-relay/source.b64').read_text()))
manifest={
    'version':version,'sourceCommit':commit,'bytes':len(packed),'sha256':digest(packed),'files':metadata,
    'chunks':chunks,'relay':relay,'feedBase64':base64.b64encode(feed.read_bytes()).decode()
}
if api('GET','git/ref/heads/'+branch)['object']['sha']!=commit:
    raise SystemExit('Preview branch changed during validation')
entries=[{'path':'deployment/preview-transfer.json','mode':'100644','type':'blob','content':json.dumps(manifest,indent=2)},
         {'path':'deployment/preview-relay.gz','mode':'100644','type':'blob','sha':relay['blob']}]
tree=api('POST','git/trees',{'base_tree':commit,'tree':entries})
staged=api('POST','git/commits',{'message':'Stage verified preview assets [skip ci]','tree':tree['sha'],'parents':[commit]})
api('PATCH','git/refs/heads/'+branch,{'sha':staged['sha'],'force':False})
print(json.dumps({'stageCommit':staged['sha'],'sourceCommit':commit,'version':version}))
