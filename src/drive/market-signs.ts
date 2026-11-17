import type { UVRect } from './world-geometry';

// Unused bottom row of the existing 1024px sign atlas. Leave a dark mip gutter on every side.
const atlasSize = 1024, y = 778, height = 234;
const tiles = { approach: { x:8, width:760 }, turn: { x:782, width:234 } } as const;
export function marketSignRect(face:keyof typeof tiles):UVRect {
  const {x, width} = tiles[face];
  return [x/atlasSize, 1-(y+height)/atlasSize, width/atlasSize, height/atlasSize];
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
function exitArrow(ctx:CanvasRenderingContext2D,x:number,y:number,size:number) {
  ctx.save(); ctx.translate(x,y); ctx.scale(size/100,size/100);
  ctx.fillStyle = '#fff3de';
  ctx.beginPath(); ctx.moveTo(4,79); ctx.lineTo(58,25); ctx.lineTo(31,25);
  ctx.lineTo(31,5); ctx.lineTo(95,5); ctx.lineTo(95,69); ctx.lineTo(75,69);
  ctx.lineTo(75,42); ctx.lineTo(20,97); ctx.closePath(); ctx.fill();
  ctx.restore();
}

export function drawMarketSigns(ctx:CanvasRenderingContext2D):void {
  ctx.save();
  ctx.fillStyle = '#180d23';
  ctx.fillRect(0,768,atlasSize,256);
  for (const [face,tile] of Object.entries(tiles)) {
    ctx.save(); ctx.translate(tile.x,y);
    ctx.fillStyle='#ff45aa'; ctx.fillRect(0,0,tile.width,10);
    if (face === 'approach') {
      awning(ctx,18,48,128);
      ctx.fillStyle='#fff3de'; ctx.textAlign='left';
      ctx.font='bold 66px sans-serif'; ctx.fillText('NEON MARKET',168,113,455);
      ctx.fillStyle='#ffaecf'; ctx.font='bold 43px sans-serif'; ctx.fillText('EXIT   220 m',170,179);
      exitArrow(ctx,646,74,92);
    } else {
      awning(ctx,13,23,104);
      exitArrow(ctx,109,98,109);
    }
    ctx.restore();
  }
  ctx.restore();
}
