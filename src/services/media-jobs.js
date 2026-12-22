import { randomUUID } from 'node:crypto';
export class MediaJobs {
  #active = null;
  #last = null;
  start(id = randomUUID()) {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id)) throw Object.assign(Error('Invalid media job ID.'), {status:400});
    if (this.#active) throw Object.assign(Error('Another local save is running. Wait for it to finish or cancel it.'), {status:409});
    if (this.#last?.id === id) throw Object.assign(Error('This save request has already been used.'), {status:409});
    const controller = new AbortController();
    const job = {id, controller, startedAt:Date.now(), stage:'uploading', percent:null};
    this.#active = job;
    return job;
  }
  update(job, patch) { if(this.#active===job && (!job.controller.signal.aborted || patch.stage==='canceling')) Object.assign(job,patch); }
  get(id) {
    const j = this.#active?.id===id ? this.#active : this.#last?.id===id ? this.#last : null;
    if (!j) return null;
    const {controller, ...safe} = j;
    return {...safe, elapsedSeconds:Math.round(((j.finishedAt || Date.now())-j.startedAt)/1000), cancelable:['uploading','hashing','analyzing','compressing','mastering'].includes(j.stage)};
  }
  cancel(id) {
    const j=this.#active;
    if(j?.id!==id || !this.get(id).cancelable) return false;
    this.update(j,{stage:'canceling',percent:null}); j.controller.abort(); return true;
  }
  finish(job,stage) {
    if(this.#active!==job)return;
    Object.assign(job,{stage,finishedAt:Date.now(),percent:stage==='complete'?100:null}); this.#last=job;this.#active=null;
  }
}
