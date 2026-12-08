'use client';

import { StarIcon } from '@/components/ui/star-icon';
import { useState, useTransition } from 'react';
import { useTranslations, useFormatter } from 'next-intl';
import { toast } from 'sonner';
import {
  ShoppingBag,
  Package,
  ShieldCheck,
  Search,
  ArrowDownUp,
  CheckCircle2,
  XCircle,
  Clock,
  PackageCheck,
  ToggleLeft,
  ToggleRight,
  Archive,
  AlertTriangle,
  History,
  Minus,
  Plus,
  Heart,
  Ban,
} from 'lucide-react';

import type { MarketItemRow, MarketOrderRow, MarketAdminOrderRow, MarketAdminView } from '@/lib/actions/market';
import {
  setMarketItemActiveAction,
  adjustMarketItemStockAction,
  cancelMarketOrderAction,
  toggleMarketWishlistAction,
  restoreMarketItemAction,
} from '@/lib/actions/market';
import { isLowStock, MARKET_CATEGORIES, type MarketCategory } from '@/lib/market';
import { GLASS_CARD, SURFACE_HERO } from '@/lib/glass';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { OrderRewardDialog } from './order-reward-dialog';
import { CreateItemDialog } from './create-item-dialog';
import { EditItemDialog } from './edit-item-dialog';
import { DeleteItemDialog } from './delete-item-dialog';
import { DecideOrderActions, type OrderDecision } from './decide-order-dialog';
import { BgVideo } from '@/components/motion/bg-video';

type MarketViewProps = {
  balance: number;
  items: MarketItemRow[];
  orders: MarketOrderRow[];
  adminView: MarketAdminView;
};

type MarketTab = 'shop' | 'myOrders' | 'admin';
type SortMode = 'default' | 'price-asc' | 'price-desc' | 'name';
type ShopFilter = 'all' | 'wishlist' | MarketCategory;

/** Heart toggle on a shop card. Optimistic: flips at once, rolls back on error. */
function WishlistHeart({ item }: { item: MarketItemRow }) {
  const t = useTranslations('market');
  const [on, setOn] = useState(item.wishlisted);
  // Only a tap that adds the item pops the heart — not hearts already on at load.
  const [pop, setPop] = useState(false);
  const [isPending, startTransition] = useTransition();

  function toggle() {
    const next = !on;
    setOn(next);
    setPop(next);
    startTransition(async () => {
      const result = await toggleMarketWishlistAction(item.id);
      if (result.error) {
        setOn(!next);
        toast.error(t(`errors.${result.error}`));
      }
    });
  }

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={toggle}
      aria-pressed={on}
      aria-label={on ? t('wishlist.remove') : t('wishlist.add')}
      title={on ? t('wishlist.remove') : t('wishlist.add')}
      data-pop={pop || undefined}
      className="m50-heart tap-scale flex size-8 items-center justify-center rounded-full border border-au-line bg-au-card text-au-muted shadow-sm transition-colors hover:text-red-600"
    >
      <Heart className={cn('size-4', on && 'fill-red-500 text-red-500')} />
    </button>
  );
}

/** "Cancel" on the buyer's own pending order — two clicks, no browser dialog. */
function CancelOrderButton({ orderId }: { orderId: string }) {
  const t = useTranslations('market');
  const [armed, setArmed] = useState(false);
  const [isPending, startTransition] = useTransition();

  function cancel() {
    if (!armed) {
      setArmed(true);
      return;
    }
    startTransition(async () => {
      const result = await cancelMarketOrderAction(orderId);
      if (result?.error) toast.error(t(`errors.${result.error}`));
      else toast.success(t('cancelSuccess'));
      setArmed(false);
    });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={isPending}
      onClick={cancel}
      onBlur={() => setArmed(false)}
      className={cn(
        'h-8 gap-1.5 text-xs font-medium',
        armed ? 'bg-red-500/10 text-red-700 hover:bg-red-500/15' : 'text-au-muted hover:text-red-700',
      )}
    >
      <Ban className="size-3.5" />
      {armed ? t('cancelConfirm') : t('cancelOrder')}
    </Button>
  );
}

function ItemActiveToggle({ item }: { item: MarketItemRow }) {
  const t = useTranslations('market');
  const [isPending, startTransition] = useTransition();

  function toggle() {
    const formData = new FormData();
    formData.set('itemId', item.id);
    formData.set('isActive', item.is_active ? 'false' : 'true');

    startTransition(async () => {
      const result = await setMarketItemActiveAction(undefined, formData);
      if (result?.error) {
        toast.error(t(`errors.${result.error}`));
      } else {
        toast.success(t('admin.itemSaved'));
      }
    });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={isPending}
      onClick={toggle}
      className={cn(
        'h-8 gap-1.5 text-xs font-medium',
        item.is_active
          ? 'text-emerald-700 hover:text-emerald-700 hover:bg-emerald-500/10'
          : 'text-au-muted hover:text-au-ink hover:bg-au-card-2',
      )}
    >
      {item.is_active ? <ToggleRight className="size-4 text-emerald-600" /> : <ToggleLeft className="size-4 text-au-muted" />}
      {item.is_active ? t('admin.active') : t('admin.inactive')}
    </Button>
  );
}

/**
 * One-click restock straight from the catalog row — the common CEO move
 * ("two more hoodies arrived") shouldn't need the full edit dialog. Hidden for
 * unlimited items, which have no stock number to move.
 */
/**
 * Restore button for archived items — one-click return to the shelf.
 */
function RestoreItemButton({ item }: { item: MarketItemRow }) {
  const t = useTranslations('market');
  const [isPending, startTransition] = useTransition();

  if (!item.archived_at) return null;

  function restore() {
    const formData = new FormData();
    formData.set('itemId', item.id);

    startTransition(async () => {
      const result = await restoreMarketItemAction(undefined, formData);
      if (result?.error) {
        toast.error(t(`errors.${result.error}`));
      } else {
        toast.success(t('admin.itemRestored'));
      }
    });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={isPending}
      onClick={restore}
      className="h-8 gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-700 hover:bg-emerald-500/10"
    >
      <Archive className="size-3.5" />
      {t('admin.restore')}
    </Button>
  );
}

function StockAdjust({ item }: { item: MarketItemRow }) {
  const t = useTranslations('market');
  const [isPending, startTransition] = useTransition();

  if (item.stock === null) return null;

  function adjust(delta: number) {
    const formData = new FormData();
    formData.set('itemId', item.id);
    formData.set('delta', String(delta));

    startTransition(async () => {
      const result = await adjustMarketItemStockAction(undefined, formData);
      if (result?.error) toast.error(t(`errors.${result.error}`));
      else toast.success(t('admin.stockUpdated'));
    });
  }

  return (
    <div className="flex items-center gap-0.5 rounded-md border border-au-line bg-au-card-2">
      <button
        type="button"
        disabled={isPending || item.stock === 0}
        onClick={() => adjust(-1)}
        aria-label={t('admin.removeOne')}
        className="tap-scale flex size-7 items-center justify-center rounded-l-md text-au-muted transition-colors hover:bg-au-card-2 hover:text-au-ink disabled:opacity-30"
      >
        <Minus className="size-3.5" />
      </button>
      <span className="min-w-7 px-1 text-center text-xs font-semibold text-au-ink tabular-nums">
        {item.stock}
      </span>
      <button
        type="button"
        disabled={isPending}
        onClick={() => adjust(1)}
        aria-label={t('admin.addOne')}
        className="tap-scale flex size-7 items-center justify-center rounded-r-md text-au-muted transition-colors hover:bg-au-card-2 hover:text-au-ink disabled:opacity-30"
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

/**
 * A pending order in the CEO queue. Holds the decision locally so the row can
 * show its approved/rejected state immediately — the server revalidation that
 * removes it from the queue lands a beat later.
 */
function PendingOrderRow({
  order,
  formattedDate,
}: {
  order: MarketAdminOrderRow;
  formattedDate: string;
}) {
  const t = useTranslations('market');
  const [decision, setDecision] = useState<OrderDecision | null>(null);

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-4 py-4 transition-colors duration-300',
        decision === 'approved' && 'bg-emerald-500/5',
        decision === 'rejected' && 'opacity-50',
      )}
    >
      <div className="flex flex-col">
        <span className="font-bold text-au-ink">
          {order.first_name} {order.last_name}
        </span>
        <span className="text-sm text-au-ink">
          {t('order')}: {order.item_name}
        </span>
        <span className="text-xs text-au-muted">{formattedDate}</span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1 text-sm font-bold text-amber-700">
          <StarIcon />
          {t('starCount', { count: order.star_cost })}
        </span>
        <DecideOrderActions order={order} onDecided={setDecision} />
      </div>
    </div>
  );
}

/** Status pill shared by "My orders" and the CEO history. */
function OrderStatusBadge({ status }: { status: MarketOrderRow['status'] }) {
  const t = useTranslations('market');

  return (
    <span
      className={cn(
        'flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold',
        status === 'pending' && 'bg-amber-500/20 text-amber-700 border-amber-500/40',
        status === 'approved' && 'bg-emerald-500/20 text-emerald-700 border-emerald-500/40',
        status === 'rejected' && 'bg-red-500/20 text-red-700 border-red-500/40',
        // Legacy rows only — the CEO UI hasn't written this status since the
        // approve/reject split.
        status === 'fulfilled' && 'bg-blue-500/20 text-blue-700 border-blue-500/40',
        status === 'cancelled' && 'bg-au-card-2 text-au-muted border-au-line',
      )}
    >
      {status === 'pending' && <Clock className="size-3" />}
      {status === 'approved' && <CheckCircle2 className="size-3" />}
      {status === 'rejected' && <XCircle className="size-3" />}
      {status === 'fulfilled' && <PackageCheck className="size-3" />}
      {status === 'cancelled' && <Ban className="size-3" />}
      {t(`status.${status}`)}
    </span>
  );
}

export function MarketView({ balance, items, orders, adminView }: MarketViewProps) {
  const t = useTranslations('market');
  const format = useFormatter();

  const [activeTab, setActiveTab] = useState<MarketTab>('shop');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('default');
  const [filter, setFilter] = useState<ShopFilter>('all');

  // Only categories that actually have items get a chip.
  const presentCategories = MARKET_CATEGORIES.filter((c) => items.some((i) => i.category === c));
  const wishlistCount = items.filter((i) => i.wishlisted).length;

  // Shop Items filtering & sorting
  const shopItems = items.filter((item) => {
    if (filter === 'wishlist' && !item.wishlisted) return false;
    if (filter !== 'all' && filter !== 'wishlist' && item.category !== filter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      item.name.toLowerCase().includes(q) ||
      (item.description && item.description.toLowerCase().includes(q))
    );
  });

  if (sortMode === 'price-asc') {
    shopItems.sort((a, b) => a.star_cost - b.star_cost);
  } else if (sortMode === 'price-desc') {
    shopItems.sort((a, b) => b.star_cost - a.star_cost);
  } else if (sortMode === 'name') {
    shopItems.sort((a, b) => a.name.localeCompare(b.name));
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header / Balance Card */}
      <div className={cn(SURFACE_HERO, 'flex flex-col gap-4 px-6 py-6 sm:px-[30px] sm:py-7')}>
        <BgVideo variant="hero" />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-[28px] leading-[34px] font-bold tracking-tight text-au-ink">
              {t('title')}
            </h1>
            <p className="text-sm text-au-muted">
              {t('subtitle')}
            </p>
          </div>

          {/* Balance Box */}
          <div className="flex items-center gap-3.5 rounded-au-ctl border border-au-line bg-white/70 px-5 py-3">
            <div className="flex size-10 items-center justify-center rounded-au-ctl bg-au-accent-soft text-au-accent-text">
              <StarIcon className="size-6" />
            </div>
            <div className="flex flex-col">
              <span className="text-xs font-medium text-au-muted">{t('yourBalance')}</span>
              <span className="text-2xl font-bold text-au-accent-text tabular-nums">
                {t('starCount', { count: balance })}
              </span>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-t border-au-ink/10 pt-4">
          <button
            type="button"
            onClick={() => setActiveTab('shop')}
            className={cn(
              'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all',
              activeTab === 'shop'
                ? 'bg-au-card-2 text-au-ink shadow-sm border border-au-line'
                : 'text-au-muted hover:text-au-ink hover:bg-au-card-2',
            )}
          >
            <ShoppingBag className="size-4" />
            {t('tabs.shop')}
            <span className="rounded-full bg-au-card-2 px-2 py-0.5 text-xs">
              {items.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('myOrders')}
            className={cn(
              'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all',
              activeTab === 'myOrders'
                ? 'bg-au-card-2 text-au-ink shadow-sm border border-au-line'
                : 'text-au-muted hover:text-au-ink hover:bg-au-card-2',
            )}
          >
            <Package className="size-4" />
            {t('tabs.myOrders')}
            {orders.length > 0 && (
              <span className="rounded-full bg-au-card-2 px-2 py-0.5 text-xs">
                {orders.length}
              </span>
            )}
          </button>

          {adminView.allowed && (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={cn(
                'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all',
                activeTab === 'admin'
                  ? 'bg-amber-500/20 text-amber-700 shadow-sm border border-amber-500/30'
                  : 'text-au-muted hover:text-au-ink hover:bg-au-card-2',
              )}
            >
              <ShieldCheck className="size-4" />
              {t('tabs.admin')}
              {adminView.pendingOrders.length > 0 && (
                <span className="rounded-full bg-red-500/80 text-white px-2 py-0.5 text-xs font-bold">
                  {adminView.pendingOrders.length}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: SHOP REWARDS */}
      {activeTab === 'shop' && (
        <div className="flex flex-col gap-5">
          {/* Search & Sort Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-au-muted" />
              <Input
                placeholder={t('searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="border-au-line bg-au-card pl-9 text-au-ink placeholder:text-au-faint"
              />
            </div>

            <div className="flex items-center gap-2">
              <ArrowDownUp className="size-4 text-au-muted" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="h-9 rounded-md border border-au-line bg-au-card px-3 text-sm text-au-ink focus:outline-none"
              >
                <option value="default" className="bg-au-card">{t('allRewards')}</option>
                <option value="price-asc" className="bg-au-card">{t('sortLowest')}</option>
                <option value="price-desc" className="bg-au-card">{t('sortHighest')}</option>
                <option value="name" className="bg-au-card">{t('admin.name')}</option>
              </select>
            </div>
          </div>

          {/* Category / wishlist chips */}
          <div className="flex flex-wrap gap-2">
            {(['all', ...presentCategories, 'wishlist'] as ShopFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  filter === f
                    ? 'border-au-ink bg-au-ink text-au-card'
                    : 'border-au-line bg-au-card text-au-muted hover:text-au-ink',
                )}
              >
                {f === 'wishlist' && <Heart className="size-3" />}
                {f === 'all' ? t('allRewards') : f === 'wishlist' ? t('wishlist.title') : t(`categories.${f}`)}
                {f === 'wishlist' && wishlistCount > 0 && <span className="tabular-nums">{wishlistCount}</span>}
              </button>
            ))}
          </div>

          {/* Items Grid */}
          {shopItems.length === 0 ? (
            <div className={cn(GLASS_CARD, 'flex flex-col items-center justify-center gap-2 py-16 text-center')}>
              <ShoppingBag className="size-12 text-au-faint" />
              <p className="text-sm text-au-muted">{t('noItems')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {shopItems.map((item, index) => {
                const isOutOfStock = item.stock !== null && item.stock <= 0;
                const missing = item.star_cost - balance;
                const progress = Math.min(100, Math.round((Math.max(balance, 0) / item.star_cost) * 100));
                return (
                  <div
                    key={item.id}
                    style={{ animationDelay: `${Math.min(index, 10) * 45}ms` }}
                    className={cn(
                      GLASS_CARD,
                      // `group` makes the thumbnail's group-hover zoom below fire.
                      'group card-lift enter-scale flex flex-col overflow-hidden rounded-xl border border-au-line',
                      'hover:border-au-faint hover:shadow-2xl',
                    )}
                  >
                    {/* Thumbnail */}
                    <div className="relative h-44 w-full overflow-hidden bg-au-card-2">
                      {item.image_url ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={item.image_url}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          // Blur-up (#24): sharpens once loaded; a CSS fallback
                          // unblurs after 2 s even if the load event was missed.
                          ref={(img) => {
                            if (img?.complete) img.dataset.loaded = '';
                          }}
                          onLoad={(e) => {
                            e.currentTarget.dataset.loaded = '';
                          }}
                          className="m-blur-up h-full w-full object-cover transition-transform duration-300"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-au-faint">
                          <PackageCheck className="size-12" />
                        </div>
                      )}

                      <div className="absolute top-2.5 left-2.5">
                        <WishlistHeart item={item} />
                      </div>

                      {/* Stock Badge */}
                      <div className="absolute top-2.5 right-2.5">
                        {item.stock === null ? (
                          <span className="rounded-full border border-emerald-500/30 bg-au-card px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                            {t('unlimitedStock')}
                          </span>
                        ) : isOutOfStock ? (
                          <span className="rounded-full border border-red-500/30 bg-au-card px-2.5 py-0.5 text-xs font-medium text-red-700">
                            {t('outOfStock')}
                          </span>
                        ) : isLowStock(item.stock) ? (
                          <span className="flex items-center gap-1 rounded-full border border-orange-500/40 bg-au-card px-2.5 py-0.5 text-xs font-semibold text-orange-700">
                            <AlertTriangle className="size-3" />
                            {t('lowStock', { count: item.stock })}
                          </span>
                        ) : (
                          <span className="rounded-full border border-amber-500/30 bg-au-card px-2.5 py-0.5 text-xs font-medium text-amber-700">
                            {t('stockLeft', { count: item.stock })}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Content */}
                    <div className="flex flex-1 flex-col justify-between gap-4 p-5">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-heading text-base font-bold text-au-ink line-clamp-1">
                            {item.name}
                          </h3>
                          <span className="flex shrink-0 items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-700 border border-amber-500/30">
                            <StarIcon />
                            {item.star_cost}
                          </span>
                        </div>

                        {item.description && (
                          <p className="line-clamp-2 text-xs text-au-muted whitespace-pre-wrap">
                            {item.description}
                          </p>
                        )}
                      </div>

                      {missing > 0 ? (
                        <div className="flex flex-col gap-1">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-au-card-2">
                            <div className="h-full rounded-full bg-amber-500" style={{ width: `${progress}%` }} />
                          </div>
                          <span className="text-xs text-au-muted">{t('starsNeeded', { count: missing })}</span>
                        </div>
                      ) : (
                        item.wishlisted && (
                          <span className="text-xs font-semibold text-emerald-700">{t('wishlist.affordable')}</span>
                        )
                      )}

                      <div className="pt-2">
                        <OrderRewardDialog item={item} balance={balance} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MY ORDERS */}
      {activeTab === 'myOrders' && (
        <div className={cn(GLASS_CARD, 'flex flex-col gap-4 p-5')}>
          <h2 className="font-heading text-lg font-semibold text-au-ink">
            {t('myOrdersTitle')}
          </h2>

          {orders.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <Package className="size-10 text-au-faint" />
              <p className="text-sm text-au-muted">{t('noOrders')}</p>
            </div>
          ) : (
            <div className="divide-y divide-au-line">
              {orders.map((order) => {
                return (
                  <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="flex size-12 shrink-0 items-center justify-center rounded-md border border-au-line bg-au-card-2 text-amber-700">
                        <ShoppingBag className="size-5" />
                      </div>
                      <div className="flex flex-col">
                        <span className="font-medium text-au-ink">{order.item_name}</span>
                        <span className="text-xs text-au-muted">
                          {format.dateTime(new Date(order.created_at), { dateStyle: 'medium', timeStyle: 'short' })}
                        </span>
                        {order.note && (
                          <span className="text-xs italic text-red-700 pt-1">
                            {t('admin.note')}: {order.note}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1 text-sm font-bold text-amber-700">
                        <StarIcon />
                        {t('starCount', { count: order.star_cost })}
                      </span>

                      {order.status === 'pending' && <CancelOrderButton orderId={order.id} />}
                      <OrderStatusBadge status={order.status} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CURATION (CEO ONLY) */}
      {activeTab === 'admin' && adminView.allowed && (
        <div className="flex flex-col gap-6">
          {/* AT-A-GLANCE COUNTS */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                { key: 'pending', value: adminView.stats.pending, tone: 'text-amber-700' },
                { key: 'approved', value: adminView.stats.approved, tone: 'text-emerald-700' },
                { key: 'rejected', value: adminView.stats.rejected, tone: 'text-red-700' },
                { key: 'starsSpent', value: adminView.stats.starsSpent, tone: 'text-au-ink' },
              ] as const
            ).map((stat) => (
              <div key={stat.key} className={cn(GLASS_CARD, 'flex flex-col gap-1 rounded-xl p-4')}>
                <span className="text-xs font-medium text-au-muted">{t(`admin.stats.${stat.key}`)}</span>
                <span className={cn('font-heading text-2xl font-bold tabular-nums', stat.tone)}>
                  {stat.value}
                </span>
              </div>
            ))}
          </div>

          {/* PENDING ORDERS QUEUE */}
          <div className={cn(GLASS_CARD, 'flex flex-col gap-4 p-5')}>
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-lg font-semibold text-au-ink">
                {t('admin.pendingOrders')}
              </h2>
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-medium text-amber-700 border border-amber-500/30">
                {adminView.pendingOrders.length}
              </span>
            </div>

            {adminView.pendingOrders.length === 0 ? (
              <p className="text-sm text-au-muted">{t('admin.noPendingOrders')}</p>
            ) : (
              <div className="divide-y divide-au-line">
                {adminView.pendingOrders.map((order) => (
                  <PendingOrderRow
                    key={order.id}
                    order={order}
                    formattedDate={format.dateTime(new Date(order.created_at), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  />
                ))}
              </div>
            )}
          </div>

          {/* ORDER HISTORY — everything already decided */}
          <div className={cn(GLASS_CARD, 'flex flex-col gap-4 p-5')}>
            <div className="flex items-center gap-2">
              <History className="size-4 text-au-muted" />
              <h2 className="font-heading text-lg font-semibold text-au-ink">
                {t('admin.orderHistory')}
              </h2>
            </div>

            {adminView.decidedOrders.length === 0 ? (
              <p className="text-sm text-au-muted">{t('admin.noOrderHistory')}</p>
            ) : (
              <div className="divide-y divide-au-line">
                {adminView.decidedOrders.map((order) => (
                  <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate font-medium text-au-ink">
                        {order.first_name} {order.last_name} · {order.item_name}
                      </span>
                      <span className="text-xs text-au-muted">
                        {format.dateTime(new Date(order.created_at), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                        {order.decided_at && (
                          <>
                            {' → '}
                            {format.dateTime(new Date(order.decided_at), {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </>
                        )}
                      </span>
                      {order.note && (
                        <span className="text-xs italic text-au-muted">
                          {t('admin.note')}: {order.note}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="flex items-center gap-1 text-sm font-bold text-amber-700">
                        <StarIcon />
                        {t('starCount', { count: order.star_cost })}
                      </span>
                      <OrderStatusBadge status={order.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* CATALOG MANAGEMENT */}
          <div className={cn(GLASS_CARD, 'flex flex-col gap-4 p-5')}>
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-heading text-lg font-semibold text-au-ink">
                {t('admin.catalogManagement')}
              </h2>
              <CreateItemDialog />
            </div>

            {adminView.items.length === 0 ? (
              <p className="text-sm text-au-muted">{t('noItems')}</p>
            ) : (
              <div className="divide-y divide-au-line">
                {adminView.items.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-4 py-3.5',
                      // Archived rows stay in the catalog (their order history
                      // still points at them) but read as retired.
                      item.archived_at && 'opacity-60',
                    )}
                  >
                    <div className="flex items-center gap-3">
                      {item.image_url ? (
                        <div className="relative size-12 shrink-0 overflow-hidden rounded-md border border-au-line">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={item.image_url} alt={item.name} referrerPolicy="no-referrer" loading="lazy" className="h-full w-full object-cover" />
                        </div>
                      ) : (
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-md border border-au-line bg-au-card-2 text-au-faint">
                          <PackageCheck className="size-5" />
                        </div>
                      )}
                      <div className="flex flex-col gap-1">
                        <span className="font-medium text-au-ink">{item.name}</span>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-au-muted">
                          <span className="rounded-full border border-au-line bg-au-card-2 px-2 py-0.5">
                            {t(`categories.${item.category}`)}
                          </span>
                          {item.wishlist_count > 0 && (
                            <span className="flex items-center gap-1 text-red-600" title={t('wishlist.count')}>
                              <Heart className="size-3 fill-current" />
                              {item.wishlist_count}
                            </span>
                          )}
                          <span>
                            {item.stock === null ? t('unlimitedStock') : t('stockLeft', { count: item.stock })}
                          </span>
                          {item.stock !== null && item.stock === 0 && (
                            <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 font-medium text-red-700">
                              {t('outOfStock')}
                            </span>
                          )}
                          {isLowStock(item.stock) && (
                            <span className="flex items-center gap-1 rounded-full border border-orange-500/40 bg-orange-500/10 px-2 py-0.5 font-semibold text-orange-700">
                              <AlertTriangle className="size-3" />
                              {t('admin.restockSoon')}
                            </span>
                          )}
                          {item.archived_at && (
                            <span className="flex items-center gap-1 rounded-full border border-au-line bg-au-card-2 px-2 py-0.5 font-medium text-au-muted">
                              <Archive className="size-3" />
                              {t('admin.archived')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className="flex items-center gap-1 text-sm font-bold text-amber-700">
                        <StarIcon />
                        {t('starCount', { count: item.star_cost })}
                      </span>
                      <StockAdjust item={item} />
                      <ItemActiveToggle item={item} />
                      <EditItemDialog item={item} />
                      {item.archived_at && <RestoreItemButton item={item} />}
                      {!item.archived_at && <DeleteItemDialog item={item} />}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}