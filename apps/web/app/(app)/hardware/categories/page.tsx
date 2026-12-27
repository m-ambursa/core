'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, patch, post } from '@/lib/api';
import { CatNode, flatCategories } from '@/lib/hardware';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { hwEdit } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Confirm, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Card, Empty, ErrorBox, Skeleton } from '@/components/ui';

type Edit = { mode: 'new'; parent: CatNode | null } | { mode: 'edit'; node: CatNode };

export default function CategoriesPage() {
  const { user } = useUser();
  const toast = useToast();
  const editable = hwEdit(user.role);
  const { data: tree, error, loading, reload } = useApi<CatNode[]>('/hardware/categories');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [edit, setEdit] = useState<Edit | null>(null);
  const [del, setDel] = useState<CatNode | null>(null);
  const [busy, setBusy] = useState(false);
  const total = tree?.reduce((s, c) => s + c.productCount, 0) ?? 0;
  const allOpen = tree ? flatCategories(tree).every((c) => !c.node.children.length || open[c.id]) : false;

  const remove = async () => {
    if (!del) return;
    setBusy(true);
    try {
      await api(`/hardware/categories/${del.id}`, { method: 'DELETE' });
      toast(`${del.name} deleted.`);
      setDel(null);
      reload();
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };

  const Row = ({ c, depth }: { c: CatNode; depth: number }) => {
    const hasKids = c.children.length > 0;
    const isOpen = !!open[c.id];
    return (
      <li>
        <div className="tree-row">
          {hasKids ? (
            <button
              className="icon-btn"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${c.name}`}
              onClick={() => setOpen({ ...open, [c.id]: !isOpen })}
            >
              <span
                style={{
                  display: 'inline-flex',
                  transform: isOpen ? 'rotate(90deg)' : undefined,
                  transition: 'transform .12s',
                }}
              >
                <Icon name="chevron" />
              </span>
            </button>
          ) : (
            <span style={{ width: 32 }} aria-hidden />
          )}
          <span className="name">
            <Link className="link" href={`/hardware/products?categoryId=${c.id}`}>
              {depth === 0 ? <strong>{c.name}</strong> : c.name}
            </Link>
            <span className="muted small">
              {' '}
              · {c.productCount} product{c.productCount === 1 ? '' : 's'}
              {hasKids && ` · ${c.children.length} subcategor${c.children.length === 1 ? 'y' : 'ies'}`}
            </span>
          </span>
          {editable && (
            <span className="tools">
              {depth < 2 && (
                <button
                  className="btn sm ghost"
                  onClick={() => setEdit({ mode: 'new', parent: c })}
                  aria-label={`Add a subcategory to ${c.name}`}
                >
                  <Icon name="plus" />
                  <span className="hide-sm">Subcategory</span>
                </button>
              )}
              <button
                className="icon-btn"
                onClick={() => setEdit({ mode: 'edit', node: c })}
                aria-label={`Rename or move ${c.name}`}
              >
                <Icon name="edit" />
              </button>
              <button className="icon-btn" onClick={() => setDel(c)} aria-label={`Delete ${c.name}`}>
                <Icon name="trash" />
              </button>
            </span>
          )}
        </div>
        {hasKids && isOpen && (
          <ul className="tree">
            {c.children.map((k) => (
              <Row key={k.id} c={k} depth={depth + 1} />
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <Page
      title="Categories"
      eyebrow="Hardware"
      sub="How the catalogue is organised. Open a category to see its products."
      actions={
        editable && (
          <button className="btn primary" onClick={() => setEdit({ mode: 'new', parent: null })}>
            <Icon name="plus" />
            New category
          </button>
        )
      }
    >
      <Card
        title={tree ? `${tree.length} categories · ${total} products` : 'Categories'}
        actions={
          tree &&
          tree.length > 0 && (
            <button
              className="btn sm"
              onClick={() =>
                setOpen(allOpen ? {} : Object.fromEntries(flatCategories(tree).map((c) => [c.id, true])))
              }
            >
              {allOpen ? 'Collapse all' : 'Expand all'}
            </button>
          )
        }
      >
        {error ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : loading && !tree ? (
          <Skeleton rows={8} cols={1} />
        ) : !tree?.length ? (
          <Empty
            title="No categories yet."
            action={
              editable && (
                <button className="btn primary" onClick={() => setEdit({ mode: 'new', parent: null })}>
                  Add the first category
                </button>
              )
            }
          />
        ) : (
          <ul className="tree">
            {tree.map((c) => (
              <Row key={c.id} c={c} depth={0} />
            ))}
          </ul>
        )}
      </Card>
      {edit && (
        <CategoryModal
          edit={edit}
          tree={tree ?? []}
          onClose={() => setEdit(null)}
          onDone={(parentId) => {
            reload();
            if (parentId) setOpen((o) => ({ ...o, [parentId]: true }));
          }}
        />
      )}
      {del &&
        (del.productCount > 0 || del.children.length > 0 ? (
          <Modal
            title={`${del.name} cannot be deleted yet`}
            onClose={() => setDel(null)}
            footer={
              <button className="btn primary" onClick={() => setDel(null)}>
                OK
              </button>
            }
          >
            <p>
              It still has{' '}
              {del.productCount > 0 ? `${del.productCount} product${del.productCount === 1 ? '' : 's'}` : ''}
              {del.productCount > 0 && del.children.length > 0 ? ' and ' : ''}
              {del.children.length > 0
                ? `${del.children.length} subcategor${del.children.length === 1 ? 'y' : 'ies'}`
                : ''}
              . Move or archive them first, so nothing is lost.
            </p>
          </Modal>
        ) : (
          <Confirm
            destructive
            title={`Delete ${del.name}?`}
            confirmLabel="Delete category"
            busy={busy}
            onConfirm={remove}
            onClose={() => setDel(null)}
            body="It is empty, so nothing else changes. This cannot be undone."
          />
        ))}
    </Page>
  );
}

function CategoryModal({
  edit,
  tree,
  onClose,
  onDone,
}: {
  edit: Edit;
  tree: CatNode[];
  onClose: () => void;
  onDone: (parentId: string | null) => void;
}) {
  const toast = useToast();
  const node = edit.mode === 'edit' ? edit.node : null;
  const [name, setName] = useState(node?.name ?? '');
  const [parentId, setParentId] = useState<string>(
    edit.mode === 'new' ? (edit.parent?.id ?? '') : (node?.parentId ?? ''),
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A category cannot move under itself or its own subcategories.
  const banned = new Set<string>();
  if (node) {
    const walk = (n: CatNode) => {
      banned.add(n.id);
      n.children.forEach(walk);
    };
    walk(node);
  }
  const parents = flatCategories(tree).filter((c) => c.depth < 2 && !banned.has(c.id));
  const save = async () => {
    if (name.trim().length < 2) return setErr('Enter a name of at least two characters.');
    setBusy(true);
    setErr(null);
    try {
      const body = { name: name.trim(), parentId: parentId || null };
      if (node) await patch(`/hardware/categories/${node.id}`, body);
      else await post('/hardware/categories', body);
      toast(node ? `${name.trim()} saved.` : `${name.trim()} added.`);
      onDone(parentId || null);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={
        node
          ? `Edit ${node.name}`
          : edit.mode === 'new' && edit.parent
            ? `New subcategory of ${edit.parent.name}`
            : 'New category'
      }
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form
        className="stack"
        style={{ gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {err && (
          <div className="alert bad" role="alert">
            {err}
          </div>
        )}
        <div className="field">
          <label htmlFor="cat-n">Name</label>
          <input
            id="cat-n"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="cat-p">Inside</label>
          <select id="cat-p" className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">Top level</option>
            {parents.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </form>
    </Modal>
  );
}
