"use client";

import Link from "next/link";
import { ArrowRight, Clock3, MapPin, ShoppingBag } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { hoursOn, weekdays, isOrderable, money, type Product, type Stall } from "@/lib/campus";
import { cartItems, LiveStorefronts, usePreview, usePreviewReady } from "@/lib/preview";
import { Back, Empty, Photo, Status } from "./ui";
import { Quantity } from "./quantity";
import { StallLoading } from "./student-loading";

const MenuState = createContext<{
  id: string; version: string; expiresAt: number; category: string; setCategory: (value: string) => void;
} | null>(null);

// Keep a category selected while the server refresh replaces the initial menu.
export function MenuSession({ id, version, expiresAt, children }: {
  id: string; version: string; expiresAt: number; children: React.ReactNode;
}) {
  const [category, setCategory] = useState("All");
  return <MenuState.Provider value={{ id, version, expiresAt, category, setCategory }}>{children}</MenuState.Provider>;
}

// Only reuse a recent public catalog if the stall route checked that same snapshot.
// A delayed response must not keep an expired menu interactive.
export function PendingMenu() {
  const catalog = useContext(LiveStorefronts);
  const session = useContext(MenuState);
  const ready = usePreviewReady();
  const expiresAt = session?.expiresAt ?? 0;
  const [openedAt] = useState(() => Date.now());
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timeout = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [expiresAt]);
  if (!ready || !session || expired || !session.version || catalog.menuVersion !== session.version ||
      openedAt >= expiresAt || expiresAt - openedAt > 30_000) return <StallLoading />;
  return <Menu id={session.id} />;
}

export function StallMenu({ stall, products, orderingPaused }: { stall: Stall; products: Product[]; orderingPaused: boolean }) {
  const catalog = useContext(LiveStorefronts);
  // Use the server's current menu for this stall and keep cart items from other stalls available.
  return <LiveStorefronts.Provider value={{
    ...catalog, orderingPaused,
    stalls: [stall, ...catalog.stalls.filter(item => item.id !== stall.id)],
    products: [...products, ...catalog.products.filter(item => item.stall !== stall.id)],
  }}><Menu key={stall.id} id={stall.id} /></LiveStorefronts.Provider>;
}

function Menu({ id }: { id?: string }) {
  const data = usePreview();
  const { category, setCategory } = useContext(MenuState)!;
  const stall = data.stalls.find(item => item.id === id && item.approval === "Approved");
  if (!stall) return <Empty title="Stall unavailable"><Link className="button" href="/order-online">Choose another vendor</Link></Empty>;
  const menu = data.products.filter(item => item.stall === stall.id && !item.archived);
  const groups = [...new Set(menu.map(item => item.category))].sort();
  const selectedCategory = groups.includes(category) ? category : "All";
  return <>
    <Back href="/order-online">Choose a vendor</Back>
    <section className="menu-intro panel">
      <Photo name={stall.photo} />
      <div><p className="eyebrow">{stall.cuisine}</p><h1>{stall.name}</h1>
        <p className="row"><MapPin size={18} />{stall.location}</p>
        {Object.keys(stall.weeklyHours ?? {}).length ? <details><summary className="text-link">Weekly hours (IST)</summary>
          <dl className="vendor-facts">{weekdays.map(day=>{
            const hours = hoursOn(day,{opens:stall.opening,closes:stall.closing},stall.weeklyHours);
            return <div key={day}><dt>{day}</dt><dd>{hours ? hours.opens+"–"+hours.closes+(hours.closes<hours.opens?" (next day)":"") : "Closed"}</dd></div>;
          })}</dl></details> : <p className="row"><Clock3 size={18} />{stall.opening}–{stall.closing} IST{stall.closing<stall.opening?" (next day)":""}</p>}
        <Status tone={isOrderable(stall) && !data.orderingPaused ? "good" : "warn"}>{isOrderable(stall) && !data.orderingPaused ? "Scheduled pickup" : "Ordering paused"}</Status>
      </div>
    </section>
    <div className="menu-layout">
      <div className="menu-content">
        <div className="chips space-y-section">{["All", ...groups].map(item => <button key={item} aria-pressed={selectedCategory === item} onClick={() => setCategory(item)}>{item}</button>)}</div>
        {!groups.length && <Empty title="Menu is being updated" />}
        {groups.filter(item => selectedCategory === "All" || item === selectedCategory).map(item => <section className="menu-group" key={item}>
          <h2>{item}</h2><div className="menu-grid">
            {menu.filter(product => product.category === item).map(product => <article className="panel product-card" key={product.id}>
              <Link href={`/products/${product.id}`} tabIndex={-1} aria-hidden="true"><Photo name={product.photo} lazy /></Link>
              <div className="product-copy"><Link href={`/products/${product.id}`}><h3>{product.name}</h3></Link>
                <small>{product.diet}</small><p>{product.description}</p>
                <div className="row between"><strong>{money(product.price)}</strong><Quantity product={product} /></div>
              </div>
            </article>)}
          </div>
        </section>)}
      </div>
      <MenuBag />
    </div>
  </>;
}

function MenuBag() {
  const data = usePreview();
  const items = cartItems(data);
  const stall = data.stalls.find(item => item.id === items[0]?.stall);
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  return <aside className="menu-bag panel panel-pad stack" aria-label="Bag summary">
    <h2 className="row"><ShoppingBag size={20} /> Your bag</h2>
    {items.length ? <>
      <p>{stall?.name}</p>
      <ul className="stack">{items.map(item => <li className="row between" key={item.id}><span>{item.qty} × {item.name}</span><strong>{money(item.price * item.qty)}</strong></li>)}</ul>
      <div className="row between total"><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
      <Link className="button full" href="/bag">View bag <ArrowRight size={17} /></Link>
    </> : <p>Add a dish from the menu to start a pickup order.</p>}
  </aside>;
}
