import { useEffect, useState } from "react";
import {
  Typography,
  Card,
  Row,
  Col,
  Progress,
  Button,
  message,
} from "antd";
import { PlusOutlined, DeleteOutlined } from "@ant-design/icons";
import { api } from "@/lib/api";
import CategoryIcon from "@/components/common/CategoryIcon";
import CategoryGrid from "@/components/common/CategoryGrid";
import EmptyState from "@/components/common/EmptyState";
import { Busy, Sk } from "@/components/common/Skeleton";
import { DEFAULT_CATEGORY_COLOR } from "@/lib/categoryIcons";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useFabAction } from "@/hooks/useFabAction";
import { MASK, amountsHidden, maskMoney, useAmountsHidden } from "@/lib/privacy";
import PrivacyToggle from "@/components/common/PrivacyToggle";
import {
  Modal,
  FormBody,
  Field,
  AmountInput,
  SelectInput,
  FormFooter,
  useFormState,
  useConfirmDelete,
} from "@/components/forms/FormKit";
import DemoChip from "@/components/common/DemoChip";

const { Text } = Typography;

const fmt = (n: number) => (amountsHidden() ? MASK : n.toFixed(2));

interface Budget {
  id: string;
  categoryId: string;
  name: string | null;
  amount: string;
  currency: string;
  period: string;
  categoryName: string | null;
  categoryColor: string | null;
  categoryIcon: string | null;
  spent: string;
}
interface Category {
  id: string;
  name: string;
  type: string;
  icon: string | null;
  color: string | null;
}

const PERIOD_OPTS = [
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

interface BudgetFormState {
  categoryId: string;
  amount: string;
  period: string;
}

export default function Budgets() {
  const [budgets, setBudgets] = useState<Budget[]>(() => api.peek<Budget[]>("/budgets") ?? []);
  const [categories, setCategories] = useState<Category[]>(() => api.peek<Category[]>("/categories") ?? []);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { state, set } = useFormState<BudgetFormState>(modalOpen, {
    categoryId: "",
    amount: "",
    period: "monthly",
  });
  const isMobile = useIsMobile();
  const confirmDelete = useConfirmDelete();
  useAmountsHidden(); // re-render when the eye flips

  const load = () => {
    setLoading(true);
    Promise.all([
      api.get<Budget[]>("/budgets"),
      api.get<Category[]>("/categories"),
    ])
      .then(([b, c]) => {
        setBudgets(b);
        setCategories(c);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  useFabAction(() => setModalOpen(true));

  const handleCreate = async () => {
    if (!state.categoryId || !state.amount || !state.period) {
      message.error("Category, amount, and period are required");
      return;
    }
    setSaving(true);
    try {
      await api.post("/budgets", {
        categoryId: state.categoryId,
        amount: String(state.amount),
        period: state.period,
        currency: "MYR",
      });
      message.success("Budget created");
      setModalOpen(false);
      load();
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.delete(`/budgets/${id}`);
      message.success("Budget deleted");
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const expenseCategories = categories.filter((c) => c.type === "expense");

  return (
    <div>
      <div className="titlebar">
        <h1 className="h1" style={{ fontSize: isMobile ? 22 : 26 }}>
          Budgets
          <DemoChip />
        </h1>
        <div className="titlebar-actions">
          <PrivacyToggle />
          {!isMobile && (
            <button
              className="btn-primary-emerald"
              onClick={() => setModalOpen(true)}
            >
              <PlusOutlined />
              Add Budget
            </button>
          )}
        </div>
      </div>

      {loading && budgets.length === 0 ? (
        <Busy
          style={
            isMobile
              ? { display: "flex", flexDirection: "column", gap: 8 }
              : { display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 16 }
          }
        >
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="panel" style={{ padding: isMobile ? 12 : 24 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
                <Sk w={28} h={28} round />
                <Sk w={["44%", "36%", "52%"][i]} h={14} />
              </div>
              <Sk w="100%" h={8} style={{ marginBottom: 12 }} />
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <Sk w={96} h={12} />
                <Sk w={64} h={12} />
              </div>
            </div>
          ))}
        </Busy>
      ) : budgets.length === 0 ? (
        <EmptyState emoji="bullseye">No budgets yet</EmptyState>
      ) : (
        <Row gutter={isMobile ? [8, 8] : [16, 16]}>
          {budgets.map((b) => {
            const spent = Number(b.spent);
            const budget = Number(b.amount);
            const percent =
              budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
            const isOver = spent > budget;
            return (
              <Col xs={24} md={8} key={b.id}>
                <Card
                  title={
                    <span className="card-title-emoji">
                      <CategoryIcon
                        name={b.categoryName}
                        iconKey={b.categoryIcon}
                        color={b.categoryColor ?? DEFAULT_CATEGORY_COLOR}
                        size={isMobile ? 28 : 32}
                      />
                      <span className="truncate">{b.categoryName || b.name || "Budget"}</span>
                    </span>
                  }
                  styles={{ body: { padding: isMobile ? 12 : 24 } }}
                  extra={
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() =>
                        confirmDelete(() => handleDelete(b.id), {
                          title: "Delete this budget?",
                          content: maskMoney(
                            `The ${b.categoryName || b.name || "this"} ${b.period} budget of RM ${budget.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} will be removed. Your transactions stay as they are.`,
                          ),
                        })
                      }
                    />
                  }
                >
                  <div className="mb-2">
                    <Text type="secondary">{b.period} budget</Text>
                  </div>
                  <Progress
                    percent={Math.round(percent)}
                    status={isOver ? "exception" : "active"}
                    strokeColor={isOver ? "#ff4d4f" : "#1677ff"}
                  />
                  <div className="flex justify-between mt-2">
                    <Text>Spent: RM {fmt(spent)}</Text>
                    <Text>Budget: RM {fmt(budget)}</Text>
                  </div>
                  {isOver && (
                    <Text type="danger" className="block mt-1">
                      Over budget by RM {fmt(spent - budget)}
                    </Text>
                  )}
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="New Budget"
        icon="plus"
      >
        <FormBody>
          <Field label="Budget Amount" required>
            <AmountInput
              value={state.amount}
              onChange={(v) => set("amount", v)}
            />
          </Field>
          <Field label="Period" required>
            <SelectInput
              value={state.period}
              onChange={(v) => set("period", v)}
              options={PERIOD_OPTS}
            />
          </Field>
          <Field label="Category" required>
            <CategoryGrid
              categories={expenseCategories}
              value={state.categoryId}
              onChange={(id) => set("categoryId", id)}
              capped
            />
          </Field>
        </FormBody>
        <FormFooter
          primary="Add Budget"
          onPrimary={handleCreate}
          onCancel={() => setModalOpen(false)}
          loading={saving}
        />
      </Modal>
    </div>
  );
}
