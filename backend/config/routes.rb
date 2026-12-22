Rails.application.routes.draw do
  namespace :api do
    get "health", to: "health#show"
    post "signup", to: "users#create"
    post "login", to: "sessions#create"
    get "me", to: "users#me"
    resources :hands, only: %i[index create]
    get "stats", to: "stats#show"
    resources :reviews, only: %i[index update]
    resources :decisions, only: [] do
      resource :coach, only: :create
    end
  end
end
