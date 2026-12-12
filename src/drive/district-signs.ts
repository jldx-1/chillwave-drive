import type { ExitLandmark } from './road';
import type { UVRect } from './world-geometry';

// The first six rows hold storefront and highway signs. Each exit gets a padded 256px strip.
export const signAtlasHeight = 1536;
const rows = {market:768, foundry:1024};
const width = 1024, height = 234;
const tiles = { approach: { x:8, width:760 }, turn: { x:782, width:234 } } as const;
export function districtSignRect(landmark:ExitLandmark,face:keyof typeof tiles):UVRect {
  const tile = tiles[face];
  return [tile.x/width, 1-(rows[landmark]+10+height)/signAtlasHeight, tile.width/width, height/signAtlasHeight];
}

function awning(ctx:CanvasRenderingContext2D,x:number,y:number,size:number) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(size/100,size/100);
  ctx.fillStyle = '#ff45aa';
  ctx.beginPath();
  ctx.moveTo(10,15); ctx.lineTo(90,15); ctx.lineTo(100,53); ctx.lineTo(0,53);
  ctx.closePath(); ctx.fill();
  for (let i=0;i<3;i++) {
    ctx.beginPath(); ctx.arc((i+.5)*100/3,52,15,0,Math.PI); ctx.fill();
  }
  ctx.fillStyle = '#ffe2ba';
  ctx.fillRect(8,74,8,16); ctx.fillRect(84,74,8,16); ctx.fillRect(8,88,84,7);
  ctx.restore();
}
// A rolled I-beam seen end-on, repeated on the face of the steel gantry.
export function steelBeam(ctx:CanvasRenderingContext2D,x:number,y:number,size:number) {
  ctx.save(); ctx.translate(x,y); ctx.scale(size/100,size/100);
  ctx.fillStyle = '#ffab26';
  ctx.fillRect(6,12,88,20); ctx.fillRect(37,30,26,40); ctx.fillRect(6,68,88,20);
  ctx.restore();
}

function exitArrow(ctx:CanvasRenderingContext2D,x:number,y:number,size:number) {
  ctx.save(); ctx.translate(x,y); ctx.scale(size/100,size/100);
  ctx.fillStyle = '#fff3de';
  ctx.beginPath(); ctx.moveTo(4,79); ctx.lineTo(58,25); ctx.lineTo(31,25);
  ctx.lineTo(31,5); ctx.lineTo(95,5); ctx.lineTo(95,69); ctx.lineTo(75,69);
  ctx.lineTo(75,42); ctx.lineTo(20,97); ctx.closePath(); ctx.fill();
  ctx.restore();
}

const artwork = {
  market: {icon:awning, title:'NEON MARKET', accent:'#ff45aa', detail:'#ffaecf', background:'#180d23'},
  foundry: {icon:steelBeam, title:'FOUNDRY BLOCK RUN', accent:'#ffab26', detail:'#ffcb74', background:'#1d160e'},
};

export function worksPanel(index:0|1|2):UVRect {
  return [(8+336*index)/width,1-1472/signAtlasHeight,320/width,128/signAtlasHeight];
}

export function drawDistrictSigns(ctx:CanvasRenderingContext2D):void {
  ctx.save();
  ctx.fillStyle='#181511';ctx.fillRect(0,1280,width,256);
  ['MELT SHOP   /   07','FREIGHT   /   02','MOTORWAY   ↖'].forEach((label,i)=>{
    const x=8+i*336;
    ctx.fillStyle='#ffac2a';ctx.fillRect(x,1344,320,9);ctx.fillRect(x,1464,320,8);
    steelBeam(ctx,x+10,1378,60);
    ctx.fillStyle='#ffe8c3';ctx.textAlign='left';ctx.font='bold 36px sans-serif';
    ctx.fillText(label,x+80,1421,227);
  });
  ctx.restore();
  for (const district of ['market','foundry'] as const) {
    const {icon,title,accent,detail,background} = artwork[district];
    ctx.save();
    ctx.translate(0,rows[district]);
    ctx.fillStyle = background; ctx.fillRect(0,0,width,256);
    for (const [face,tile] of Object.entries(tiles)) {
      ctx.save(); ctx.translate(tile.x,10);
      ctx.fillStyle=accent; ctx.fillRect(0,0,tile.width,10);
      if (face === 'approach') {
        icon(ctx,18,48,128);
        ctx.fillStyle='#fff3de'; ctx.textAlign='left';
        ctx.font='bold 66px sans-serif'; ctx.fillText(title,168,113,455);
        ctx.fillStyle=detail; ctx.font='bold 43px sans-serif'; ctx.fillText('EXIT   220 m',170,179);
        exitArrow(ctx,646,74,92);
      } else {
        icon(ctx,13,23,104);
        exitArrow(ctx,109,98,109);
      }
      ctx.restore();
    }
    ctx.restore();
  }
}
