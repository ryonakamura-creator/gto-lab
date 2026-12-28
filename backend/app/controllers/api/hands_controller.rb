module Api
  class HandsController < ApplicationController
    before_action :authenticate!

    HAND_FIELDS = %i[client_key stack_bb net_bb hero_button players hero_position hero_cards cpu_cards board result showdown played_at].freeze
    DECISION_FIELDS = %i[street board hole_cards hero_button pot_bb to_call_bb players_in_hand position raises_before
                         chosen_id chosen_label equity pot_odds].freeze

    def index
      hands = current_user.hand_records.recent.includes(:decisions).limit(params.fetch(:limit, 20).to_i.clamp(1, 100))
      render json: hands.map { |h| hand_json(h) }
    end

    # 1 ハンド分を、判断（decisions）ごとまとめて 1 トランザクションで保存する。
    # 同じ client_key のハンドがもうあれば、新しく作らずにそれを返す（通信の失敗で送り直しても二重にならない）。
    def create
      saved = find_saved
      return render json: hand_json(saved) if saved

      hand = current_user.hand_records.new(hand_params)
      decision_params.each do |d|
        hand.decisions.new(d.merge(user: current_user))
      end
      if hand.save
        render json: hand_json(hand), status: :created
      else
        errors = hand.errors.full_messages + hand.decisions.flat_map { |d| d.errors.full_messages }
        render json: { error: errors.uniq.to_sentence }, status: :unprocessable_content
      end
    rescue ActiveRecord::RecordNotUnique
      # 同時に 2 回届いたとき。先に保存されたほうを返す。
      render json: hand_json(find_saved)
    end

    private

    def find_saved
      key = params.require(:hand)[:client_key]
      current_user.hand_records.find_by(client_key: key.to_s) if key.present?
    end

    def hand_params
      log = Array(params.dig(:hand, :log)).map { |e| e.permit(:player, :street, :amount, :allIn, action: %i[type to]).to_h }
      params.require(:hand).permit(*HAND_FIELDS).merge(log:)
    end

    def decision_params
      Array(params.dig(:hand, :decisions)).map do |d|
        d.permit(*DECISION_FIELDS).merge(options: d[:options].to_a.map { |o| o.permit(:id, :label, :ev, :stdErr, :oversized).to_h })
      end
    end

    def hand_json(h)
      h.as_json(except: %i[user_id client_key created_at updated_at]).merge(
        "stack_bb" => h.stack_bb.to_f, "net_bb" => h.net_bb.to_f,
        "decisions" => h.decisions.map(&:as_json)
      )
    end
  end
end
