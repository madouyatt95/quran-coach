export type ReaderFraming = 'text' | 'page';
// Keep the stored zoom scale compatible with existing preferences and backups.
export const READER_BASE_ZOOM = 1.15;
export const READER_PAPER_WIDTH = 600, READER_PAPER_HEIGHT = 860;
const SPREAD_GAP = 4;

/** Enlarge the verified 468-unit text column without recomposing any lines.
 * In text framing only the outer decoration is cropped; vertical scrolling
 * preserves legibility on short screens and in the upper half of a desk.
 * Page framing fits the entire sheet (or spread) into the available viewport.
 */
export function readerPageScale(width:number,height:number,spread:boolean,_immersive:boolean,zoom:number,framing:ReaderFraming='text',page=3,gutter=SPREAD_GAP){
    const available=Math.max(1,width-(spread?gutter:0));
    const fullWidth=spread?READER_PAPER_WIDTH*2:READER_PAPER_WIDTH;
    // 4 units of safety either side of the verified text bounds. Keep the
    // central gutter in spreads; never enlarge beyond a whole visible line.
    const opening=page<=2;
    const textWidth=spread?(opening?992:1076):(opening?392:476);
    const fit=framing==='page'
        ?Math.min(available/fullWidth,Math.max(1,height)/READER_PAPER_HEIGHT)
        :available/textWidth;
    return Math.min(fit,1.6)*zoom/READER_BASE_ZOOM;
}

/** At least 267 CSS pixels of text per leaf on compact inner displays, without a short landscape spread. */
export function canShowBookSpread(width:number,height:number,desk=false){return width>=620&&height>=(desk?160:320);}

/** A desk uses its wide upper pane for two leaves, independently of a saved
 * single-page preference. An explicit single-page choice still wins at flat. */
export function readerShowsSpread(width:number,height:number,layout:'plain'|'desk'|'book',choice:'auto'|'plain'|'desk'|'book',preferred:boolean,landscape:boolean){
 return layout!=='book'&&(layout==='desk'||preferred||choice==='auto'&&landscape)&&canShowBookSpread(width,height,layout==='desk');
}
