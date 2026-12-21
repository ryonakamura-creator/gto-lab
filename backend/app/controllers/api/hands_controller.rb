module Api
  class HandsController < ApplicationController
    before_action :authenticate!

    HAND_FIELDS = %i[stack_bb net_bb hero_button players hero_position hero_cards cpu_cards board result showdown played_at].freeze
    DECISION_FIELDS = %i[street board hole_cards hero_button pot_bb to_call_bb players_in_hand position raises_before
                         chosen_id chosen_label equity pot_odds].freeze

    def index
      hands = current_user.hand_records.recent.includes(:decisions).limit(params.fetch(:limit, 20).to_i.clamp(1, 100))
      render json: hands.map { |h| hand_json(h) }
    end

    # 1 ハンド分を、判断（decisions）ごとまとめて 1 トランザクションで保存する。
    def create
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
    end

    private

    def hand_params
      log = Array(params.dig(:hand, :log)).map { |e| e.permit(:player, :street, :amount, :allIn, action: %i[type to]).to_h }
      params.require(:hand).permit(*HAND_FIELDS).merge(log:)
    end

    def decision_params
      Array(params.dig(:hand, :decisions)).map do |d|
        d.permit(*DECISION_FIELDS).merge(options: d[:options].to_a.map { |o| o.permit(:id, :label, :ev, :stdErr).to_h })
      end
    end

    def hand_json(h)
      h.as_json(except: %i[user_id created_at updated_at]).merge(
        "stack_bb" => h.stack_bb.to_f, "net_bb" => h.net_bb.to_f,
        "decisions" => h.decisions.map(&:as_json)
      )
    end
  end
end
