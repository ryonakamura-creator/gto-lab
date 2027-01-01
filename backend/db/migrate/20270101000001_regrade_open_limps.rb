# 一番乗りのリンプを「最善」にしない決め方に変えたので、これまでに「リンプが最善」と保存した判断を採点し直す。
# 最善手・損失・評価は Decision が保存のたびに計算するので、保存し直すだけでよい。
class RegradeOpenLimps < ActiveRecord::Migration[8.0]
  def up
    Decision.where(street: 0, pot_bb: 1.5, best_id: "call").where("to_call_bb > 0").find_each do |d|
      d.coach = nil # 前の最善手についての解説なので消す
      # 1 件の失敗で公開が止まらないように、保存できないものは前のまま残す
      say "decision #{d.id}: #{d.errors.full_messages.join(', ')}" unless d.save
    end
  end

  # 前の採点には戻さない（戻しても表の形は同じ）
  def down; end
end
