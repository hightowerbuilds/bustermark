/** Full text is useful for late self-write recognition, but must not outlive open files indefinitely. */
export class DiskCache {
  private entries = new Map<string,string>();
  private bytes = 0;
  constructor(private readonly budget = 16 * 1024 * 1024) {}
  get sizeBytes(){return this.bytes;}
  get count(){return this.entries.size;}
  get(path:string){const text=this.entries.get(path);if(text!==undefined){this.entries.delete(path);this.entries.set(path,text);}return text;}
  delete(path:string){const value=this.entries.get(path);if(value!==undefined)this.bytes-=value.length*2;this.entries.delete(path);}
  set(path:string,text:string){
    this.delete(path);if(text.length*2>this.budget)return;
    this.entries.set(path,text);this.bytes+=text.length*2;
    while(this.bytes>this.budget || this.entries.size>256)this.delete(this.entries.keys().next().value!);
  }
  move(oldPath:string,newPath:string|null){
    for(const [path,text] of [...this.entries])if(path===oldPath || path.startsWith(oldPath+"/")){this.delete(path);if(newPath)this.set(newPath+path.slice(oldPath.length),text);}
  }
}
