'use client';

import * as React from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { useProductVariantContext } from '@/components/products/product-variant-provider';
import { getFinishSwatchVisual } from '@/lib/product-variants/swatch';
import type { ProductOptionValue } from '@/lib/types';

function SwatchPreview({
  value,
  finishName,
}: {
  value: ProductOptionValue;
  finishName: string;
}) {
  const visual = getFinishSwatchVisual(finishName, value);

  if (visual.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={visual.imageUrl}
        alt=""
        aria-hidden="true"
        loading="lazy"
        className="h-full w-full rounded-full object-cover"
      />
    );
  }

  if (visual.background) {
    return (
      <span
        aria-hidden="true"
        data-testid="swatch-color"
        className="block h-full w-full rounded-full ring-1 ring-inset ring-black/10"
        style={{ background: visual.background }}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      data-testid="swatch-fallback"
      className="flex h-full w-full items-center justify-center rounded-full bg-muted text-[10px] font-semibold uppercase text-foreground ring-1 ring-inset ring-black/10"
    >
      {finishName.slice(0, 2)}
    </span>
  );
}

export function ProductVariantSelector() {
  const {
    choices,
    selectedVariant,
    selectedFinishName,
    isUnavailable,
    selectVariant,
  } = useProductVariantContext();

  if (choices.length === 0) return null;

  const availabilityLabel =
    selectedVariant?.availability === 'made_to_order'
      ? 'Made to order'
      : selectedVariant?.availability === 'out_of_stock'
        ? 'Currently unavailable'
        : 'In stock';

  return (
    <div className="mt-6 space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs font-semibold uppercase tracking-ultra text-gold-deep">
          Finish
        </span>
        <span aria-live="polite" className="text-sm font-medium text-foreground">
          {selectedFinishName || 'Select a finish'}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Select a finish"
        className="flex flex-wrap items-center gap-2.5"
      >
        {choices.map(({ value, variant }) => {
          const isSelected = selectedVariant?.id === variant.id;
          const variantUnavailable =
            variant.availability === 'out_of_stock' || variant.stockQuantity === 0;
          const finishName = value.name || variant.finishName || 'Finish';

          return (
            <button
              key={variant.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={`${finishName}${variantUnavailable ? ' (unavailable)' : ''}`}
              title={finishName}
              data-testid="variant-finish-swatch"
              data-finish-name={finishName}
              onClick={() => selectVariant(variant.id)}
              className={`relative h-11 w-11 rounded-full border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                isSelected
                  ? 'border-gold-deep ring-2 ring-gold/60 ring-offset-2 ring-offset-background'
                  : 'border-border hover:border-gold/70'
              } ${variantUnavailable ? 'opacity-55' : ''}`}
            >
              <span className="absolute inset-1 overflow-hidden rounded-full bg-background">
                <SwatchPreview value={value} finishName={finishName} />
              </span>
              {isSelected && (
                <Check
                  aria-hidden="true"
                  className="absolute -right-0.5 -top-0.5 h-4 w-4 rounded-full bg-foreground p-[2px] text-background shadow-sm"
                />
              )}
              {variantUnavailable && (
                <span
                  aria-hidden="true"
                  className="absolute inset-1 rounded-full bg-background/35"
                />
              )}
            </button>
          );
        })}
      </div>

      <p
        className={`flex items-center gap-1.5 text-xs ${
          isUnavailable ? 'text-amber-600' : 'text-muted-foreground'
        }`}
      >
        {isUnavailable && <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />}
        {availabilityLabel}
        {selectedVariant?.sku ? ` · SKU: ${selectedVariant.sku}` : ''}
      </p>
      {choices.length > 1 && (
        <p className="text-xs text-muted-foreground">
          Select a finish to see its image and availability.
        </p>
      )}
    </div>
  );
}
