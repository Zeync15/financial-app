import { useEffect, useMemo, useState } from "react";
import { Button, message } from "antd";
import {
  Modal,
  FormBody,
  Field,
  SelectInput,
  FormFooter,
  useConfirmDelete,
} from "@/components/forms/FormKit";
import {
  PlusOutlined,
  DeleteOutlined,
  EditOutlined,
  HolderOutlined,
} from "@ant-design/icons";
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { api } from "@/lib/api";
import EmptyState from "@/components/common/EmptyState";
import { Busy, Sk, SkListPanel } from "@/components/common/Skeleton";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useFabAction } from "@/hooks/useFabAction";
import { DEFAULT_CATEGORY_COLOR } from "@/lib/categoryIcons";
import {
  EMOJI_PREFIX,
  emojiIsDark,
  emojiKeyOf,
  emojiLabel,
  emojiSrc,
  nextCategoryColor,
} from "@/lib/emojiCatalog";
import CategoryIcon from "@/components/common/CategoryIcon";
import EmojiPicker from "@/components/categories/EmojiPicker";
import DemoChip from "@/components/common/DemoChip";

interface Category {
  id: string;
  userId: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  type: string;
}

interface SortableTileProps {
  cat: Category;
  isMobile: boolean;
  onEdit: (cat: Category) => void;
  onDelete: (id: string) => void;
}

function SortableTile({
  cat,
  isMobile,
  onEdit,
  onDelete,
}: SortableTileProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: cat.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 2 : undefined,
    boxShadow: isDragging ? "0 12px 28px rgba(0,0,0,0.45)" : undefined,
    position: "relative",
  };

  const color = cat.color || DEFAULT_CATEGORY_COLOR;
  const isUserOwned = !!cat.userId;
  const confirmDelete = useConfirmDelete();

  const grip = (
    <span
      className="cat-grip"
      title="Drag to reorder"
      {...attributes}
      {...listeners}
    >
      <HolderOutlined />
    </span>
  );

  const actions = (
    <div
      style={{ display: "flex", gap: 6 }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        className="cat-icon-btn"
        title={isUserOwned ? "Edit" : "Default category — cannot edit"}
        disabled={!isUserOwned}
        onClick={() => isUserOwned && onEdit(cat)}
      >
        <EditOutlined />
      </button>
      {isUserOwned ? (
        <button
          className="cat-icon-btn danger"
          title="Delete"
          onClick={() =>
            confirmDelete(() => onDelete(cat.id), {
              title: "Delete this category?",
              content: `${cat.name} will be removed. This can’t be undone.`,
            })
          }
        >
          <DeleteOutlined />
        </button>
      ) : (
        <button
          className="cat-icon-btn danger"
          title="Default category — cannot delete"
          disabled
        >
          <DeleteOutlined />
        </button>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <div ref={setNodeRef} className="tx-row" style={style}>
        {grip}
        <CategoryIcon name={cat.name} iconKey={cat.icon} color={color} size={36} />
        <div className="meta">
          <div className="lbl">{cat.name}</div>
        </div>
        {actions}
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      className="panel"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "12px 14px",
        ...style,
      }}
    >
      {grip}
      <CategoryIcon name={cat.name} iconKey={cat.icon} color={color} size={40} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 14,
            fontWeight: 600,
            color: "var(--t1)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {cat.name}
        </div>
      </div>
      {actions}
    </div>
  );
}

export default function Categories() {
  const [categories, setCategories] = useState<Category[]>(() => api.peek<Category[]>("/categories") ?? []);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"expense" | "income">("expense");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [formState, setFormState] = useState({
    name: "",
    type: "expense" as "expense" | "income",
    // The emoji picked in the form ("fork_and_knife"), or null to keep the
    // category's current icon.
    pick: null as string | null,
  });
  const isMobile = useIsMobile();

  const load = () => {
    setLoading(true);
    api
      .get<Category[]>("/categories")
      .then(setCategories)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(
    () => categories.filter((c) => c.type === activeTab),
    [categories, activeTab],
  );

  // DnD sensors — small activation distance so the drag only kicks in
  // after the pointer actually moves a bit (lets normal taps through).
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = async (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = filtered.findIndex((c) => c.id === active.id);
    const newIdx = filtered.findIndex((c) => c.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    const newOrder = arrayMove(filtered, oldIdx, newIdx);
    setCategories((prev) => {
      const others = prev.filter((c) => c.type !== activeTab);
      return [...others, ...newOrder];
    });
    const order = newOrder.map((c, i) => ({ id: c.id, sortOrder: i }));
    try {
      await api.put("/categories/reorder", { order });
    } catch (err: any) {
      message.error(err?.message ?? "Reorder failed");
      load();
    }
  };

  const openCreate = () => {
    setEditing(null);
    setFormState({ name: "", type: activeTab, pick: null });
    setModalOpen(true);
  };
  useFabAction(openCreate);

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setFormState({
      name: cat.name,
      type: cat.type as "expense" | "income",
      pick: emojiKeyOf(cat.icon),
    });
    setModalOpen(true);
  };

  const handleSubmit = async () => {
    if (!formState.name.trim()) {
      message.error("Name is required");
      return;
    }
    try {
      const icon = formState.pick ? EMOJI_PREFIX + formState.pick : editing?.icon ?? null;
      const payload = {
        name: formState.name.trim(),
        type: formState.type,
        icon,
        // The form doesn't ask for a colour: a new category gets the next one
        // from the palette, and an edit keeps the colour it has.
        color: editing ? undefined : nextCategoryColor(categories.map((c) => c.color)),
      };
      if (editing) {
        await api.put(`/categories/${editing.id}`, payload);
        message.success("Category updated");
      } else {
        await api.post("/categories", payload);
        message.success("Category created");
      }
      setModalOpen(false);
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const setField = <K extends keyof typeof formState>(
    k: K,
    v: (typeof formState)[K],
  ) => setFormState((s) => ({ ...s, [k]: v }));

  const handleDelete = async (id: string) => {
    try {
      await api.delete(`/categories/${id}`);
      message.success("Category deleted");
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  // First load: title and buttons stay on screen, the data parts are grey
  // blocks (canvas row 16). A reload after a save keeps what is shown.
  const skeleton = loading && categories.length === 0;

  return (
    <div>
      <div className="titlebar">
        <h1 className="h1" style={{ fontSize: isMobile ? 22 : 26 }}>
          Categories
          <DemoChip />
        </h1>
        {!isMobile && (
          <button className="btn-primary-emerald" onClick={openCreate}>
            <PlusOutlined />
            Add Category
          </button>
        )}
      </div>

      <div style={{ marginBottom: 16 }}>
        <div className="seg" style={isMobile ? { display: "flex" } : undefined}>
          <span
            className={activeTab === "expense" ? "on" : ""}
            onClick={() => setActiveTab("expense")}
            style={isMobile ? { flex: 1, textAlign: "center" } : undefined}
          >
            Expense
          </span>
          <span
            className={activeTab === "income" ? "on" : ""}
            onClick={() => setActiveTab("income")}
            style={isMobile ? { flex: 1, textAlign: "center" } : undefined}
          >
            Income
          </span>
        </div>
      </div>

      {skeleton ? (
        isMobile ? (
          <Busy>
            <SkListPanel rows={8} />
          </Busy>
        ) : (
          <Busy style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
            {Array.from({ length: 9 }, (_, i) => (
              <div key={i} className="panel" style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                <Sk w={36} h={36} round />
                <Sk w={["48%", "36%", "56%"][i % 3]} h={13} />
              </div>
            ))}
          </Busy>
        )
      ) : filtered.length === 0 ? (
        <EmptyState emoji="label">{`No ${activeTab} categories yet`}</EmptyState>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={filtered.map((c) => c.id)}
            strategy={
              isMobile ? verticalListSortingStrategy : rectSortingStrategy
            }
          >
            {isMobile ? (
              <div className="panel" style={{ overflow: "hidden" }}>
                {filtered.map((cat) => (
                  <SortableTile
                    key={cat.id}
                    cat={cat}
                    isMobile
                    onEdit={openEdit}
                    onDelete={handleDelete}
                  />
                ))}
              </div>
            ) : (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: 12,
                }}
              >
                {filtered.map((cat) => (
                  <SortableTile
                    key={cat.id}
                    cat={cat}
                    isMobile={false}
                    onEdit={openEdit}
                    onDelete={handleDelete}
                  />
                ))}
              </div>
            )}
          </SortableContext>
        </DndContext>
      )}

      {isMobile && (
        <div style={{ paddingTop: 16 }}>
          <Button
            type="dashed"
            className="btn-add"
            block
            icon={<PlusOutlined />}
            onClick={openCreate}
          >
            Add Category
          </Button>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Category" : "New Category"}
        icon={editing ? "pencil" : "plus"}
        fullscreen
        fill
      >
        {/* The form fits the screen: only the emoji grid scrolls. */}
        <FormBody fill>
          <Field label="Name" required>
            <span className="fld fld-emoji">
              <span className="fld-emoji-ic" aria-hidden>
                {formState.pick ? (
                  <img
                    src={emojiSrc(formState.pick)}
                    alt=""
                    width={20}
                    height={20}
                    className={emojiIsDark(formState.pick) ? "cat-emoji-dark" : undefined}
                  />
                ) : editing ? (
                  <CategoryIcon
                    name={editing.name}
                    iconKey={editing.icon}
                    color={editing.color || DEFAULT_CATEGORY_COLOR}
                    size={28}
                  />
                ) : (
                  <img src={emojiSrc("label")} alt="" width={20} height={20} style={{ opacity: 0.45 }} />
                )}
              </span>
              <input
                className="fld-input"
                value={formState.name}
                onChange={(e) => setField("name", e.target.value)}
                placeholder="e.g. Groceries"
                autoFocus={!isMobile}
              />
            </span>
          </Field>
          <Field label="Type" required>
            <SelectInput
              value={formState.type}
              onChange={(v) => setField("type", v as "expense" | "income")}
              options={[
                { value: "expense", label: "Expense" },
                { value: "income", label: "Income" },
              ]}
            />
          </Field>
          <Field
            label="Icon"
            className="field-fill"
            aside={formState.pick ? emojiLabel(formState.pick) : "Pick one, or search"}
          >
            <EmojiPicker value={formState.pick} onChange={(k) => setField("pick", k)} />
          </Field>
        </FormBody>
        <FormFooter
          primary={editing ? "Save Changes" : "Add Category"}
          onPrimary={handleSubmit}
          onCancel={() => setModalOpen(false)}
        />
      </Modal>
    </div>
  );
}
