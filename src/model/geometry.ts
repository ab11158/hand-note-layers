import { AnnotationStroke, FunctionCurve, FunctionKind, FunctionPlot, ShapeKind, ShapeLineStyle, StrokePoint } from "./annotation";

export const FUNCTION_PRESETS: Record<FunctionKind, { label: string; formula: string; params: Record<string, number> }> = {
  constant: { label: "常数函数", formula: "y = k", params: { k: 1 } },
  linear: { label: "一次函数", formula: "y = a(x-h)+k", params: { a: 1, h: 0, k: 0 } },
  quadratic: { label: "二次函数", formula: "y = a(x-h)²+k", params: { a: 0.5, h: 0, k: -1 } },
  power: { label: "幂函数", formula: "y = a(x-h)^n+k", params: { a: 1, n: 3, h: 0, k: 0 } },
  radical: { label: "根式函数", formula: "y = a√(x-h)+k", params: { a: 1, h: 0, k: 0 } },
  reciprocal: { label: "反比例函数", formula: "y = a/(x-h)+k", params: { a: 1, h: 0, k: 0 } },
  exponential: { label: "指数函数", formula: "y = b^(x-h)+k", params: { b: 2, h: 0, k: 0 } },
  logarithm: { label: "对数函数", formula: "y = log_b(x-h)+k", params: { b: 2, h: 0, k: 0 } },
  sine: { label: "正弦函数", formula: "y = a sin(w(x-h))+k", params: { a: 1, w: 1, h: 0, k: 0 } },
  cosine: { label: "余弦函数", formula: "y = a cos(w(x-h))+k", params: { a: 1, w: 1, h: 0, k: 0 } },
  tangent: { label: "正切函数", formula: "y = a tan(w(x-h))+k", params: { a: 1, w: 1, h: 0, k: 0 } },
  absolute: { label: "绝对值函数", formula: "y = a|x-h|+k", params: { a: 1, h: 0, k: 0 } }
};

export const SOLID_SHAPES: Array<{ kind: ShapeKind; label: string; icon: string }> = [
  { kind: "triangular-pyramid", label: "三棱锥", icon: "pyramid" },
  { kind: "quadrilateral-pyramid", label: "四棱锥", icon: "pyramid" },
  { kind: "triangular-prism", label: "三棱柱", icon: "tent" },
  { kind: "quadrilateral-prism", label: "四棱柱", icon: "box" },
  { kind: "cylinder", label: "圆柱", icon: "cylinder" },
  { kind: "cone", label: "圆锥", icon: "cone" },
  { kind: "frustum", label: "圆台", icon: "cone" },
  { kind: "sphere", label: "球", icon: "circle" }
];

export interface GeometryPath {
  points: StrokePoint[];
  color?: string;
  lineStyle?: ShapeLineStyle;
  thin?: boolean;
}
const p = (x: number, y: number): StrokePoint => ({ x, y, pressure: 0.5 });
const mix = (a: StrokePoint, b: StrokePoint, t: number): StrokePoint => p(a.x + (b.x-a.x)*t, a.y + (b.y-a.y)*t);

export function evaluateFunction(curve: FunctionCurve, x: number): number {
  const { a = 1, b = 2, h = 0, k = 0, w = 1, n = 3 } = curve.params;
  const t = x - h;
  switch (curve.kind) {
    case "constant": return k;
    case "linear": return a*t+k;
    case "quadratic": return a*t*t+k;
    case "power": return a*Math.pow(t,n)+k;
    case "radical": return t < 0 ? NaN : a*Math.sqrt(t)+k;
    case "reciprocal": return t === 0 ? NaN : a/t+k;
    case "exponential": return b > 0 && b !== 1 ? Math.pow(b,t)+k : NaN;
    case "logarithm": return t > 0 && b > 0 && b !== 1 ? Math.log(t)/Math.log(b)+k : NaN;
    case "sine": return a*Math.sin(w*t)+k;
    case "cosine": return a*Math.cos(w*t)+k;
    case "tangent": return Math.abs(Math.cos(w*t)) < 1e-8 ? NaN : a*Math.tan(w*t)+k;
    case "absolute": return a*Math.abs(t)+k;
  }
}

export function validateFunction(curve: FunctionCurve): boolean {
  if (!FUNCTION_PRESETS[curve.kind] || !/^#[\da-f]{6}$/i.test(curve.color)) return false;
  const defaults = FUNCTION_PRESETS[curve.kind].params;
  if (Object.keys(defaults).some(key => !Number.isFinite(curve.params[key]) || Math.abs(curve.params[key]) > 10000)) return false;
  if ("b" in defaults && (curve.params.b <= 0 || Math.abs(curve.params.b - 1) < 0.001)) return false;
  if ("w" in defaults && (curve.params.w < 0.05 || curve.params.w > 20)) return false;
  return !("n" in defaults) || (Number.isInteger(curve.params.n) && Math.abs(curve.params.n) <= 12 && curve.params.n !== 0);
}

export function readFunctionPlot(value: unknown): FunctionPlot | undefined {
  const plot = value as FunctionPlot;
  if (!plot?.range || !Array.isArray(plot.curves) || plot.curves.length > 24) return undefined;
  const { xmin, xmax, ymin, ymax } = plot.range;
  if (![xmin,xmax,ymin,ymax].every(Number.isFinite) || xmax-xmin < 0.1 || ymax-ymin < 0.1 ||
      Math.max(...[xmin,xmax,ymin,ymax].map(Math.abs)) > 10000) return undefined;
  if (!plot.curves.every(c => c && typeof c.id === "string" && c.params && validateFunction(c))) return undefined;
  const copy=JSON.parse(JSON.stringify(plot)) as FunctionPlot;
  if(!copy.curves.some(c=>c.id===copy.activeCurveId)) copy.activeCurveId=copy.curves[copy.curves.length-1]?.id;
  return copy;
}

// An affine frame keeps axes and curves intact through the existing move/scale/rotate tools.
export function plotPoint(stroke: AnnotationStroke, x: number, y: number): StrokePoint {
  const [a,b,,d] = stroke.points;
  const r = stroke.functionPlot!.range;
  const u = (x-r.xmin)/(r.xmax-r.xmin), v = (r.ymax-y)/(r.ymax-r.ymin);
  return p(a.x+(b.x-a.x)*u+(d.x-a.x)*v, a.y+(b.y-a.y)*u+(d.y-a.y)*v);
}

export function plotCoordinates(stroke: AnnotationStroke, point: StrokePoint): { x: number; y: number } | null {
  const [a,b,,d] = stroke.points;
  if (!a || !b || !d || !stroke.functionPlot) return null;
  const ux=b.x-a.x, uy=b.y-a.y, vx=d.x-a.x, vy=d.y-a.y, det=ux*vy-uy*vx;
  if (Math.abs(det) < 1e-10) return null;
  const px=point.x-a.x, py=point.y-a.y;
  const u=(px*vy-py*vx)/det, v=(ux*py-uy*px)/det, r=stroke.functionPlot.range;
  return { x:r.xmin+u*(r.xmax-r.xmin), y:r.ymax-v*(r.ymax-r.ymin) };
}

export function resizeFunctionFrame(source:AnnotationStroke,index:number,point:StrokePoint):StrokePoint[] | null {
  const q=plotCoordinates(source,point);if(!q) return null;
  const r=source.functionPlot!.range,u=(q.x-r.xmin)/(r.xmax-r.xmin),v=(r.ymax-q.y)/(r.ymax-r.ymin);
  const left=index===0||index===3,top=index===0||index===1;
  const u0=left?Math.min(.92,u):0,u1=left?1:Math.max(.08,u);
  const v0=top?Math.min(.92,v):0,v1=top?1:Math.max(.08,v);
  const [a,b,,d]=source.points;
  return [[u0,v0],[u1,v0],[u1,v1],[u0,v1]].map(([u,v])=>p(a.x+(b.x-a.x)*u+(d.x-a.x)*v,a.y+(b.y-a.y)*u+(d.y-a.y)*v));
}

export interface FunctionHandle { point: StrokePoint; label: string; curveIndex: number; role: "position" | "shape" | "period" }
export function functionHandles(stroke: AnnotationStroke): FunctionHandle[] {
  if (!stroke.functionPlot || stroke.points.length < 4) return [];
  const result: FunctionHandle[] = [];
  const r=stroke.functionPlot.range;
  const active=stroke.functionPlot.activeCurveId ?? stroke.functionPlot.curves[stroke.functionPlot.curves.length-1]?.id;
  stroke.functionPlot.curves.forEach((curve,curveIndex) => {
    if (curve.id !== active) return;
    const {h=0,k=0,w=1,b=2}=curve.params;
    const add=(x:number,y:number,role:FunctionHandle["role"],label:string):void => {
      if (Number.isFinite(x) && Number.isFinite(y)) result.push({point:plotPoint(stroke,x,y),label:`${curveIndex+1} · ${FUNCTION_PRESETS[curve.kind].label}：${label}`,curveIndex,role});
    };
    // The origin handle is a parameter reference (not always on the curve, e.g. an asymptote).
    add(curve.kind === "constant" ? (r.xmin+r.xmax)/2 : h,k,"position",curve.kind === "constant" ? "高度" : "平移 / 顶点");
    if (curve.kind === "constant") return;
    let dx=1;
    if (curve.kind === "sine" || curve.kind === "tangent") dx=Math.PI/(curve.kind === "sine" ? 2*w : 4*w);
    if (curve.kind === "cosine") dx=0;
    if (curve.kind === "logarithm") dx=b;
    add(h+dx,evaluateFunction(curve,h+dx),"shape",["sine","cosine","tangent"].includes(curve.kind) ? "振幅" : "斜率 / 开口 / 底数");
    if (["sine","cosine","tangent"].includes(curve.kind)) {
      const dx2=(curve.kind === "tangent" ? Math.PI : Math.PI*2)/w;
      add(h+dx2,evaluateFunction(curve,h+dx2),"period","周期");
    }
  });
  return result;
}

export function dragFunctionHandle(stroke: AnnotationStroke, index: number, point: StrokePoint): boolean {
  const handle=functionHandles(stroke)[index], q=plotCoordinates(stroke,point);
  if (!handle || !q) return false;
  const curve=stroke.functionPlot!.curves[handle.curveIndex], next={...curve.params};
  const {h=0,k=0,w=1}=next;
  if (handle.role === "position") { next.k=q.y; if (curve.kind !== "constant") next.h=q.x; }
  else if (handle.role === "period") next.w=Math.max(0.05,Math.min(20,(curve.kind === "tangent" ? Math.PI : Math.PI*2)/Math.max(0.05,q.x-h)));
  else {
    const dx=q.x-h, dy=q.y-k;
    switch(curve.kind) {
      case "linear": if(Math.abs(dx)>0.05) next.a=dy/dx; break;
      case "quadratic": if(Math.abs(dx)>0.05) next.a=dy/(dx*dx); break;
      case "power": if(Math.abs(dx)>0.05) next.a=dy/Math.pow(dx,next.n); break;
      case "absolute": if(Math.abs(dx)>0.05) next.a=dy/Math.abs(dx); break;
      case "radical": if(dx>0.05) next.a=dy/Math.sqrt(dx); break;
      case "reciprocal": if(Math.abs(dx)>0.05) next.a=dy*dx; break;
      case "exponential": if(Math.abs(dx)>0.05 && dy>0) next.b=Math.pow(dy,1/dx); break;
      case "logarithm": if(dx>0 && Math.abs(dy)>0.05) next.b=Math.pow(dx,1/dy); break;
      case "sine": case "cosine": case "tangent": next.a=dy; break;
    }
  }
  if (!validateFunction({...curve,params:next})) return false;
  curve.params=next;
  return true;
}

function crossesPole(curve: FunctionCurve, x1: number, x2: number): boolean {
  const {h=0,w=1,n=3}=curve.params;
  if (curve.kind === "reciprocal" || (curve.kind === "power" && n<0)) return x1<=h && x2>=h;
  if(curve.kind !== "tangent") return false;
  return Math.floor((w*(x1-h)+Math.PI/2)/Math.PI) !== Math.floor((w*(x2-h)+Math.PI/2)/Math.PI);
}

function functionPaths(stroke: AnnotationStroke): GeometryPath[] {
  const {range:r,curves}=stroke.functionPlot!;
  const paths:GeometryPath[]=[];
  const add=(coords:number[][],color:string,thin=false,lineStyle:ShapeLineStyle="solid"):void => {
    paths.push({points:coords.map(([x,y])=>plotPoint(stroke,x,y)),color,thin,lineStyle});
  };
  if(r.ymin<=0 && r.ymax>=0) add([[r.xmin,0],[r.xmax,0]],"#64748b",true);
  if(r.xmin<=0 && r.xmax>=0) add([[0,r.ymin],[0,r.ymax]],"#64748b",true);
  const tick=(r.ymax-r.ymin)*0.012, tickX=(r.xmax-r.xmin)*0.008;
  const stepX=Math.pow(10,Math.floor(Math.log10((r.xmax-r.xmin)/8)));
  const stepY=Math.pow(10,Math.floor(Math.log10((r.ymax-r.ymin)/8)));
  if(r.ymin<=0 && r.ymax>=0) for(let x=Math.ceil(r.xmin/stepX)*stepX,i=0; x<=r.xmax && i<100; x+=stepX,i++) add([[x,-tick],[x,tick]],"#64748b",true);
  if(r.xmin<=0 && r.xmax>=0) for(let y=Math.ceil(r.ymin/stepY)*stepY,i=0; y<=r.ymax && i<100; y+=stepY,i++) add([[-tickX,y],[tickX,y]],"#64748b",true);
  for(const curve of curves) {
    // Clip in mathematical coordinates and split at poles; never bridge an asymptote.
    let run:StrokePoint[]=[];
    const flush=():void=>{if(run.length>1) paths.push({points:run,color:curve.color,lineStyle:curve.lineStyle});run=[];};
    const count=960;
    for(let i=0;i<=count;i++) {
      const x=r.xmin+(r.xmax-r.xmin)*i/count, y=evaluateFunction(curve,x);
      const prevX=r.xmin+(r.xmax-r.xmin)*(i-1)/count;
      if(!Number.isFinite(y) || y<r.ymin || y>r.ymax || (i>0 && crossesPole(curve,prevX,x))) {flush();continue;}
      run.push(plotPoint(stroke,x,y));
    }
    flush();
  }
  return paths;
}

const SOLID_EDGES:Record<string,number[][]>={
  "triangular-pyramid":[[0,1],[1,2],[2,0],[0,3],[1,3],[2,3]],
  "quadrilateral-pyramid":[[0,1],[1,2],[2,3],[3,0],[0,4],[1,4],[2,4],[3,4]],
  "triangular-prism":[[0,1],[1,2],[2,0],[3,4],[4,5],[5,3],[0,3],[1,4],[2,5]],
  "quadrilateral-prism":[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]]
};
export function solidPoints(kind: ShapeKind,start:StrokePoint,end:StrokePoint):StrokePoint[] | null {
  const x=Math.min(start.x,end.x),y=Math.min(start.y,end.y),w=Math.abs(end.x-start.x),h=Math.abs(end.y-start.y);
  const coords:Record<string,number[][]>={
    "triangular-pyramid":[[0,0.8],[1,0.8],[0.6,1],[0.5,0]],
    "quadrilateral-pyramid":[[0,0.8],[0.65,1],[1,0.65],[0.35,0.45],[0.5,0]],
    "triangular-prism":[[0,0.35],[0.65,0.35],[0.32,0],[0.35,1],[1,1],[0.67,0.65]],
    "quadrilateral-prism":[[0,0.28],[0.72,0.28],[0.72,1],[0,1],[0.28,0],[1,0],[1,0.72],[0.28,0.72]],
    cylinder:[[0.5,0.18],[1,0.18],[0.5,0],[0.5,0.82],[1,0.82],[0.5,0.64]],
    cone:[[0.5,0.82],[1,0.82],[0.5,0.64],[0.5,0]],
    frustum:[[0.5,0.82],[1,0.82],[0.5,0.64],[0.5,0.12],[0.8,0.12],[0.5,0]],
    sphere:[[0.5,0],[1,0.5],[0.5,1],[0,0.5]]
  };
  return coords[kind]?.map(([u,v])=>p(x+u*w,y+v*h))??null;
}

function rim(points:StrokePoint[],offset:number):StrokePoint[] {
  const [c,x,y]=points.slice(offset,offset+3);
  if(!c || !x || !y) return [];
  return Array.from({length:97},(_,i)=>{
    const t=i*Math.PI*2/96;
    return p(c.x+(x.x-c.x)*Math.cos(t)+(y.x-c.x)*Math.sin(t),c.y+(x.y-c.y)*Math.cos(t)+(y.y-c.y)*Math.sin(t));
  });
}

export function smoothPoints(points:StrokePoint[],closed=false):StrokePoint[] {
  if(points.length<3) return points;
  const result:StrokePoint[]=[];
  const get=(i:number):StrokePoint=>closed ? points[(i+points.length)%points.length] : points[Math.max(0,Math.min(points.length-1,i))];
  for(let i=0;i<(closed?points.length:points.length-1);i++) {
    const a=get(i-1),b=get(i),c=get(i+1),d=get(i+2);
    for(let j=0;j<16;j++) {
      const t=j/16,t2=t*t,t3=t2*t;
      const interpolate=(v0:number,v1:number,v2:number,v3:number):number=>0.5*((2*v1)+(-v0+v2)*t+(2*v0-5*v1+4*v2-v3)*t2+(-v0+3*v1-3*v2+v3)*t3);
      result.push(p(interpolate(a.x,b.x,c.x,d.x),interpolate(a.y,b.y,c.y,d.y)));
    }
  }
  result.push({...get(closed?0:points.length-1)});
  return result;
}

const plotCache = new WeakMap<AnnotationStroke, { points: StrokePoint[]; range: FunctionPlot["range"]; curves: Array<{ params: Record<string,number>; color: string; lineStyle: ShapeLineStyle }>; paths: GeometryPath[] }>();

export function geometryPaths(stroke: AnnotationStroke): GeometryPath[] | null {
  if(stroke.shape === "function" && stroke.functionPlot && stroke.points.length >= 4) {
    const plot=stroke.functionPlot,cached=plotCache.get(stroke);
    if(cached && cached.range===plot.range && cached.points.length===stroke.points.length && cached.points.every((p,i)=>p===stroke.points[i]) &&
        cached.curves.length===plot.curves.length && cached.curves.every((c,i)=>c.params===plot.curves[i].params && c.color===plot.curves[i].color && c.lineStyle===plot.curves[i].lineStyle)) return cached.paths;
    const paths=functionPaths(stroke);
    plotCache.set(stroke,{points:stroke.points.slice(),range:plot.range,curves:plot.curves.map(c=>({params:c.params,color:c.color,lineStyle:c.lineStyle})),paths});
    return paths;
  }
  return otherGeometryPaths(stroke);
}

function otherGeometryPaths(stroke: AnnotationStroke): GeometryPath[] | null {
  const points=stroke.points,kind=stroke.shape;
  if(kind==="smooth-path" || kind==="free-curve") return [{points:smoothPoints(points,stroke.closed)}];
  if(kind==="point" && points[0]) return [{points:[points[0],p(points[0].x+0.00001,points[0].y)]}];
  if(SOLID_EDGES[kind]) return SOLID_EDGES[kind].filter(edge=>edge.every(i=>points[i])).map(edge=>({points:edge.map(i=>points[i])}));
  if(["cylinder","cone","frustum"].includes(kind)) {
    const bottom=rim(points,0); if(!bottom.length) return [];
    const result:GeometryPath[]=[{points:bottom}];
    if(kind==="cone") {
      if(points[3]) result.push({points:[bottom[48],points[3],bottom[0]]});
    } else {
      const top=rim(points,3); if(top.length) result.push({points:top},{points:[bottom[0],top[0]]},{points:[bottom[48],top[48]]});
    }
    return result;
  }
  if(kind==="sphere" && points.length>=4) {
    const center=p(points.reduce((sum,p)=>sum+p.x,0)/4,points.reduce((sum,p)=>sum+p.y,0)/4);
    const x=p(center.x+(points[1].x-points[3].x)/2,center.y+(points[1].y-points[3].y)/2);
    const y=p(center.x+(points[0].x-points[2].x)/2,center.y+(points[0].y-points[2].y)/2);
    const outline=rim([center,x,y],0);
    const lat=rim([center,x,mix(center,y,0.3)],0);
    const lon=rim([center,mix(center,x,0.3),y],0);
    return [{points:outline},{points:lat,lineStyle:"dashed",thin:true},{points:lon,lineStyle:"dashed",thin:true}];
  }
  return null;
}

export function drawGeometry(context:CanvasRenderingContext2D,stroke:AnnotationStroke,width:number,height:number,offsetX=0,offsetY=0):boolean {
  const paths=geometryPaths(stroke); if(!paths) return false;
  context.save(); context.lineCap="round"; context.lineJoin="round";
  for(const path of paths) {
    const style=path.lineStyle??stroke.lineStyle, size=path.thin?Math.max(0.7,stroke.size*0.45):stroke.size;
    context.strokeStyle=path.color??stroke.color; context.lineWidth=size;
    context.setLineDash(style==="dashed"?[Math.max(6,size*3),Math.max(4,size*2)]:style==="dotted"?[Math.max(1,size*0.4),Math.max(4,size*2)]:[]);
    context.beginPath();
    path.points.forEach((point,i)=>{const x=point.x*width-offsetX,y=point.y*height-offsetY; if(i) context.lineTo(x,y); else context.moveTo(x,y);});
    context.stroke();
  }
  context.restore(); return true;
}
