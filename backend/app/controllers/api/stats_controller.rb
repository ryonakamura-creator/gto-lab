module Api
  class StatsController < ApplicationController
    before_action :authenticate!

    def show
      q = StatsQuery.new(current_user)
      render json: { summary: q.summary, spots: q.spots, daily: q.daily }
    end
  end
end
