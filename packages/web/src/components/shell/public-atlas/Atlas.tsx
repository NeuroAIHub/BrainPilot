import type {AtlasCitation} from "../../chat/atlasCitationState";
import { MapBrowser } from "./MapBrowser";
import type {Review} from "./MapSource";
type Data=typeof import("./catalog");
export type AtlasProps={locate?:AtlasCitation;zh:boolean;review?:Review;data:Data};
export const readAtlas=()=>import("./catalog");
export function Atlas({zh,review,data,locate}:AtlasProps){
 return <MapBrowser {...{zh,review,locate,...data}}/>;
}
