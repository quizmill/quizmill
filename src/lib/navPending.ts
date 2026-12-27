/**
 * Tap feedback for page changes.
 *
 * The prerendered page is on screen well before its scripts have loaded
 * and run — on a phone with a large pack, seconds before. A link tapped
 * in that window is an ordinary browser navigation that loads a whole new
 * document, and nothing on screen says the tap landed. Even once the app
 * is running, a route whose code is still on its way shows nothing.
 *
 * So the layout ships this as a parser-executed inline script: it works
 * before any bundle has arrived. A tap on a same-origin link marks
 * <html> (a thin bar across the top, styled in globals.css) and the link
 * itself (it dims), until the page changes or the new document replaces
 * this one. Nothing is stored; it never blocks or alters the navigation.
 */

/** Set on <html> while a tapped link's page is on its way. */
export const NAV_PENDING_ATTR = 'data-nav-pending';
/** Set on the tapped link itself. */
export const NAV_TARGET_ATTR = 'data-nav-target';
/** Give up after this long: a navigation something cancelled must not
 *  leave the bar running. */
export const NAV_PENDING_TIMEOUT_MS = 8000;

export const NAV_PENDING_BOOTSTRAP = `(function(){try{
var d=document,r=d.documentElement,t=0;
function clear(){clearTimeout(t);r.removeAttribute(${JSON.stringify(NAV_PENDING_ATTR)});
var l=d.querySelectorAll('[${NAV_TARGET_ATTR}]');for(var i=0;i<l.length;i++)l[i].removeAttribute(${JSON.stringify(NAV_TARGET_ATTR)})}
d.addEventListener('click',function(e){
if(e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;
if(!a||a.hasAttribute('download'))return;
var g=a.getAttribute('target');if(g&&g!=='_self')return;
var u;try{u=new URL(a.getAttribute('href'),location.href)}catch(x){return}
if(u.origin!==location.origin)return;
if(u.pathname===location.pathname&&u.search===location.search)return;
clear();a.setAttribute(${JSON.stringify(NAV_TARGET_ATTR)},'');r.setAttribute(${JSON.stringify(NAV_PENDING_ATTR)},'');
t=setTimeout(clear,${NAV_PENDING_TIMEOUT_MS});
},true);
// The app's router commits a page change with pushState/replaceState;
// back/forward and a page restored from the back-forward cache end it too.
['pushState','replaceState'].forEach(function(k){var o=history[k];
history[k]=function(){clear();return o.apply(this,arguments)}});
addEventListener('popstate',clear);addEventListener('pageshow',clear);
}catch(e){}})();`;
