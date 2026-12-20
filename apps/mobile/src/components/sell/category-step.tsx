import type { CategorySummary, CategoryTreeNode } from '@bholtav/api-client';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useI18n } from '@/lib/i18n/i18n-context';
import { localized } from '@/lib/sell/format';
import { useCategoryTree } from '@/lib/sell/queries';

function CategoryRow({
  label,
  selected,
  opens,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  /** Opens a list of sub-categories (shows an arrow). */
  opens: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={opens ? 'button' : 'radio'}
      accessibilityLabel={label}
      accessibilityState={opens ? { disabled } : { checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 flex-row items-center justify-between rounded-lg border px-4 py-3 ${
        selected
          ? 'border-primary bg-surface dark:border-primary-dark dark:bg-surface-dark'
          : 'border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark'
      }`}
    >
      <Text
        className={`flex-1 text-base ${
          selected
            ? 'font-semibold text-primary dark:text-primary-dark'
            : 'text-text dark:text-text-dark'
        }`}
      >
        {label}
      </Text>
      {opens ? (
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no"
          className="text-lg text-text-muted dark:text-text-muted-dark"
        >
          ›
        </Text>
      ) : null}
    </Pressable>
  );
}

function parentOf(tree: readonly CategoryTreeNode[], categoryId: string | null): string | null {
  if (categoryId === null) return null;
  const parent = tree.find((node) => node.children.some((child) => child.id === categoryId));
  return parent?.id ?? null;
}

/**
 * Step 1: a top-level category, then a sub-category. Only leaf categories can hold listings
 * (a top-level category without sub-categories is a leaf itself).
 */
export function CategoryStep({
  selectedId,
  onChoose,
  busy,
  error,
  disabled = false,
}: {
  selectedId: string | null;
  onChoose: (category: CategorySummary) => void;
  /** The choice is being saved. */
  busy: boolean;
  error: string | null;
  disabled?: boolean;
}) {
  const { t, language } = useI18n();
  const tree = useCategoryTree();
  const [openId, setOpenId] = useState<string | null | undefined>(undefined);

  if (tree.isPending) {
    return (
      <View className="items-center py-8">
        <ActivityIndicator accessibilityLabel={t('common.loading')} />
      </View>
    );
  }
  if (tree.isError) {
    return (
      <View className="gap-3">
        <Notice message={t('sell.category.load_failed')} />
        <Button
          label={t('common.retry')}
          variant="secondary"
          onPress={() => {
            void tree.refetch();
          }}
        />
      </View>
    );
  }

  const nodes = tree.data.items;
  // Until the seller opens another one, show the sub-categories of the current choice.
  const shownParentId = openId === undefined ? parentOf(nodes, selectedId) : openId;
  const parent = nodes.find((node) => node.id === shownParentId);
  const inactive = disabled || busy;

  return (
    <View className="gap-4">
      <Heading title={t('sell.category.title')} subtitle={t('sell.category.subtitle')} />
      {error === null ? null : <Notice message={error} />}
      {busy ? <ActivityIndicator accessibilityLabel={t('common.saving')} /> : null}

      {parent === undefined ? (
        <View accessibilityRole="radiogroup" className="gap-2">
          {nodes.map((node) => (
            <CategoryRow
              key={node.id}
              label={localized(node.name, language)}
              selected={node.id === selectedId || node.id === parentOf(nodes, selectedId)}
              opens={!node.isLeaf || node.children.length > 0}
              disabled={inactive}
              onPress={() => {
                if (node.isLeaf && node.children.length === 0) onChoose(node);
                else setOpenId(node.id);
              }}
            />
          ))}
        </View>
      ) : (
        <View className="gap-2">
          <Button
            label={`‹ ${t('sell.category.all')}`}
            accessibilityLabel={t('sell.category.all')}
            variant="ghost"
            onPress={() => {
              setOpenId(null);
            }}
          />
          <Text
            accessibilityRole="header"
            className="text-lg font-semibold text-text dark:text-text-dark"
          >
            {t('sell.category.choose_sub', { category: localized(parent.name, language) })}
          </Text>
          <View accessibilityRole="radiogroup" className="gap-2">
            {parent.children.map((child) => (
              <CategoryRow
                key={child.id}
                label={localized(child.name, language)}
                selected={child.id === selectedId}
                opens={false}
                disabled={inactive || !child.isLeaf}
                onPress={() => {
                  onChoose(child);
                }}
              />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
